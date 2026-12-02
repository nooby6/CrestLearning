import "server-only";
import type { WalletEntry } from "@prisma/client";
import prisma from "./prisma";
import { PaystackError, PaystackNetworkError, paystackConfigured, verifyCharge, verifyTransfer } from "./paystack";

let lastRun = 0;
let running: Promise<{ settled: number }> | null = null;
const STALE_MS = 60 * 60_000;
const MISSING_GRACE_MS = 5 * 60_000;
const MIN_GAP_MS = 3_000;

/**
 * Asks Paystack about every top-up and teacher payment still waiting, and settles the ones it has finished.
 * Called by the live wallet feed (every few seconds while a wallet page is open), when pages open, and from Paystack's webhook.
 * The portal never trusts a webhook body on its own: it always re-checks with Paystack by reference.
 * All waiting items are checked at once, and overlapping calls share one run.
 */
export async function syncWallet(opts: { force?: boolean; ref?: string } = {}): Promise<{ settled: number }> {
  if (!paystackConfigured()) return { settled: 0 };
  if (opts.ref) return run(opts.ref);
  if (running) return running;
  if (!opts.force && Date.now() - lastRun < MIN_GAP_MS) return { settled: 0 };
  lastRun = Date.now();
  running = run().finally(() => (running = null));
  return running;
}

async function run(ref?: string) {
  const pending = await prisma.walletEntry.findMany({
    where: { status: "PENDING", provider: "paystack", providerRef: ref ? ref : { not: null } },
    take: 50,
  });
  const results = await Promise.all(pending.map((e) => settle(e).catch(() => false)));
  return { settled: results.filter(Boolean).length };
}

async function settle(e: WalletEntry): Promise<boolean> {
  const age = Date.now() - +e.createdAt;
  const stale = age > STALE_MS;
  // A reference Paystack hasn't seen yet may still be on its way; only give up on it after a few minutes.
  const tooSoon = (s: { done: boolean; ok?: boolean; missing?: boolean }) => s.done && !s.ok && s.missing && age < MISSING_GRACE_MS;
  try {
    if (e.kind === "DEPOSIT") {
      const s = await verifyCharge(e.providerRef!);
      if (tooSoon(s)) return false;
      if (s.done && s.ok) {
        await prisma.walletEntry.update({ where: { id: e.id }, data: { status: "COMPLETED", reference: s.receipt ?? e.reference, paystackId: s.id ?? e.paystackId } });
        return true;
      }
      if ((s.done && !s.ok) || stale) {
        const why = s.done && !s.ok ? s.reason : "Not paid within an hour";
        await prisma.walletEntry.update({ where: { id: e.id }, data: { status: "FAILED", note: [e.note, why].filter(Boolean).join(" · ") } });
        return true;
      }
      return false;
    }
    if (e.kind === "TEACHER_PAYMENT") {
      const s = await verifyTransfer(e.providerRef!);
      if (!s.done || tooSoon(s)) {
        if (s.id && !e.paystackId) await prisma.walletEntry.update({ where: { id: e.id }, data: { paystackId: s.id } });
        return false;
      }
      if (s.ok) {
        await prisma.$transaction([
          prisma.walletEntry.update({ where: { id: e.id }, data: { status: "COMPLETED", reference: s.reference, paystackId: s.id ?? e.paystackId } }),
          ...(e.payoutId ? [prisma.teacherPayout.update({ where: { id: e.payoutId }, data: { status: "PAID", reference: s.reference, paidAt: new Date() } })] : []),
        ]);
      } else {
        // The money didn't reach the teacher: the lessons become owed again. Paystack returns the money to its balance.
        await prisma.$transaction([
          prisma.walletEntry.update({ where: { id: e.id }, data: { status: "FAILED", paystackId: s.id ?? e.paystackId, note: [e.note, s.reason].filter(Boolean).join(" · ") } }),
          ...(e.payoutId ? [prisma.teacherPayout.delete({ where: { id: e.payoutId } })] : []),
        ]);
      }
      return true;
    }
    return false;
  } catch (err) {
    if (!(err instanceof PaystackError) && !(err instanceof PaystackNetworkError)) console.error("[syncWallet]", e.id, err);
    return false;
  }
}
