import "server-only";
import prisma from "./prisma";
import { PaystackError, PaystackNetworkError, paystackConfigured, verifyCharge, verifyTransfer } from "./paystack";

let lastRun = 0;
const STALE_MS = 60 * 60_000;
const MISSING_GRACE_MS = 5 * 60_000;

/**
 * Asks Paystack about every top-up and teacher payment still waiting, and settles the ones it has finished.
 * Called when the wallet or payments pages open (at most every 15 seconds) and from Paystack's webhook.
 * The portal never trusts a webhook body on its own: it always re-checks with Paystack by reference.
 */
export async function syncWallet(opts: { force?: boolean; ref?: string } = {}) {
  if (!paystackConfigured()) return { settled: 0 };
  if (!opts.force && !opts.ref && Date.now() - lastRun < 15_000) return { settled: 0 };
  lastRun = Date.now();

  const pending = await prisma.walletEntry.findMany({
    where: { status: "PENDING", provider: "paystack", providerRef: opts.ref ? opts.ref : { not: null } },
    take: 50,
  });
  let settled = 0;
  for (const e of pending) {
    const age = Date.now() - +e.createdAt;
    const stale = age > STALE_MS;
    // A reference Paystack hasn't seen yet may still be on its way; only give up on it after a few minutes.
    const tooSoon = (s: { done: boolean; ok?: boolean; missing?: boolean }) => s.done && !s.ok && s.missing && age < MISSING_GRACE_MS;
    try {
      if (e.kind === "DEPOSIT") {
        const s = await verifyCharge(e.providerRef!);
        if (tooSoon(s)) continue;
        if (s.done && s.ok) {
          await prisma.walletEntry.update({ where: { id: e.id }, data: { status: "COMPLETED", reference: s.receipt ?? e.reference } });
          settled++;
        } else if ((s.done && !s.ok) || stale) {
          const why = s.done && !s.ok ? s.reason : "Not paid within an hour";
          await prisma.walletEntry.update({ where: { id: e.id }, data: { status: "FAILED", note: [e.note, why].filter(Boolean).join(" · ") } });
          settled++;
        }
      } else if (e.kind === "TEACHER_PAYMENT") {
        const s = await verifyTransfer(e.providerRef!);
        if (!s.done || tooSoon(s)) continue;
        if (s.ok) {
          await prisma.$transaction([
            prisma.walletEntry.update({ where: { id: e.id }, data: { status: "COMPLETED", reference: s.reference } }),
            ...(e.payoutId ? [prisma.teacherPayout.update({ where: { id: e.payoutId }, data: { status: "PAID", reference: s.reference, paidAt: new Date() } })] : []),
          ]);
        } else {
          // The money didn't leave: the lessons become owed again and the wallet keeps the money.
          await prisma.$transaction([
            prisma.walletEntry.update({ where: { id: e.id }, data: { status: "FAILED", note: [e.note, s.reason].filter(Boolean).join(" · ") } }),
            ...(e.payoutId ? [prisma.teacherPayout.delete({ where: { id: e.payoutId } })] : []),
          ]);
        }
        settled++;
      }
    } catch (err) {
      if (!(err instanceof PaystackError) && !(err instanceof PaystackNetworkError)) console.error("[syncWallet]", e.id, err);
    }
  }
  return { settled };
}
