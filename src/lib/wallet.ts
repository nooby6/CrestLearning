import "server-only";
import type { Prisma } from "@prisma/client";
import prisma from "./prisma";
import { BRAND } from "./brand";
import { formatMoney } from "./format";
import { unstable_cache } from "next/cache";
import { availableBalance, balanceLedger, bankCodes, paystackConfigured, paystackTestMode, type LedgerRow } from "./paystack";

/**
 * The school wallet. Money is added when it reaches the school's payment account, and teacher pay is taken from it.
 * The balance is always the sum of the entries, so it can be traced line by line.
 */
export async function walletBalance(db: Prisma.TransactionClient | typeof prisma = prisma) {
  // Confirmed money, minus payments still on their way (that money is already spoken for).
  const [done, sending] = await Promise.all([
    db.walletEntry.aggregate({ _sum: { amount: true }, where: { status: "COMPLETED" } }),
    db.walletEntry.aggregate({ _sum: { amount: true }, where: { status: "PENDING", amount: { lt: 0 } } }),
  ]);
  return (done._sum.amount ?? 0) + (sending._sum.amount ?? 0);
}

/** How much an entry counts towards the balance right now. */
export const effectiveAmount = (e: { amount: number; status: "PENDING" | "COMPLETED" | "FAILED" }) =>
  e.status === "COMPLETED" || (e.status === "PENDING" && e.amount < 0) ? e.amount : 0;

/** Serialises wallet changes so two payments can't both spend the same shillings. */
export const lockWallet = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(724001)`;

/** Which payment provider the wallet is linked to. Until one is connected, the office records money in and out. */
export function walletProvider() {
  if (paystackConfigured()) return { connected: true as const, name: "Paystack", test: paystackTestMode() };
  return { connected: false as const, name: null, test: false };
}

export const walletAccountName = () => process.env.WALLET_ACCOUNT_NAME || BRAND.name;

export const WALLET_IN_METHODS = [
  { value: "MPESA", label: "M-Pesa" },
  { value: "BANK_TRANSFER", label: "Bank transfer" },
  { value: "CARD", label: "Card" },
  { value: "CASH", label: "Cash" },
] as const;

export const walletMethodLabel = (m: string | null) => WALLET_IN_METHODS.find((x) => x.value === m)?.label ?? (m || "—");

export const WALLET_KIND_LABEL = {
  DEPOSIT: "Money added",
  TEACHER_PAYMENT: "Teacher payment",
  REVERSAL: "Payment reversed",
  WITHDRAWAL: "Money taken out",
} as const;

/** Kenyan banks Paystack can pay into, cached for a day. Null when Paystack isn't connected or can't be reached. */
export const cachedBankCodes = unstable_cache(
  async () => {
    if (!paystackConfigured()) return null;
    try {
      return await bankCodes();
    } catch {
      return null;
    }
  },
  ["paystack-bank-codes-ke"],
  { revalidate: 86_400 },
);

/* ------------------------------------------------------------------ live wallet (Paystack connected) */

/**
 * With Paystack connected, the wallet *is* the school's Paystack balance: the figure shown is the one Paystack
 * reports, and the history is Paystack's own balance history, so fees, settlements and payments made outside
 * the portal are all included and the two can never drift apart.
 * Results are shared for two seconds so several open pages don't each call Paystack.
 */
type Snapshot = { balance: number | null; ledger: LedgerRow[] | null; problem: string | null; at: number };
let snap: Snapshot | null = null;
let inflight: Promise<Snapshot> | null = null;

export async function paystackSnapshot(maxAgeMs = 2_000): Promise<Snapshot> {
  if (snap && Date.now() - snap.at < maxAgeMs) return snap;
  if (inflight) return inflight;
  inflight = (async () => {
    const [bal, led] = await Promise.allSettled([availableBalance(), balanceLedger({ perPage: 60 })]);
    const problem = bal.status === "rejected" ? (bal.reason instanceof Error ? bal.reason.message : "Couldn’t reach Paystack") : null;
    snap = { balance: bal.status === "fulfilled" ? bal.value : null, ledger: led.status === "fulfilled" ? led.value.rows : null, problem, at: Date.now() };
    return snap;
  })().finally(() => (inflight = null));
  return inflight;
}

/** Forget the shared snapshot, e.g. right after money moved. */
export const dropPaystackSnapshot = () => void (snap = null);

/** The money available to pay teachers: Paystack's balance when connected (null if it can't be reached), else the portal's records. */
export async function currentBalance(): Promise<{ amount: number | null; source: "paystack" | "portal" }> {
  if (!paystackConfigured()) return { amount: await walletBalance(), source: "portal" };
  return { amount: (await paystackSnapshot()).balance, source: "paystack" };
}

export type HistoryRow = { id: string; at: Date; title: string; detail: string | null; amount: number; balance: number };

const MODEL_LABEL: Record<string, [string, string]> = {
  // model: [money in, money out]
  transaction: ["Payment received", "Payment taken back"],
  transfer: ["Transfer returned", "Transfer sent"],
  settlement: ["Settlement", "Settled to the school’s bank account"],
  refund: ["Refund returned", "Refund to a customer"],
  dispute: ["Dispute resolved", "Held for a dispute"],
};

/** Paystack's balance history, each line explained with what the portal knows about it. */
export async function paystackHistory(rows: LedgerRow[]): Promise<HistoryRow[]> {
  const ids = Array.from(new Set(rows.map((r) => r.modelRow).filter((x): x is string => !!x)));
  const entries = ids.length
    ? await prisma.walletEntry.findMany({ where: { paystackId: { in: ids } }, select: { paystackId: true, kind: true, amount: true, note: true, reference: true } })
    : [];
  const byId = new Map(entries.map((e) => [e.paystackId!, e]));
  return rows.map((r) => {
    const model = r.model.toLowerCase();
    const e = r.modelRow ? byId.get(r.modelRow) : undefined;
    const matches = e && ((model.includes("transfer") && e.kind === "TEACHER_PAYMENT") || (model.includes("transaction") && e.kind === "DEPOSIT"));
    let title: string;
    const bits: string[] = [];
    if (matches && e.kind === "TEACHER_PAYMENT") {
      title = r.difference < 0 ? "Teacher payment" : "Teacher payment returned";
      if (e.note) bits.push(e.note);
      const fee = Math.abs(r.difference) - Math.abs(e.amount);
      if (r.difference < 0 && fee > 0) bits.push(`includes ${formatMoney(fee)} Paystack fee`);
    } else if (matches && e.kind === "DEPOSIT") {
      title = "M-Pesa top-up";
      if (e.note) bits.push(e.note.replace(/^M-Pesa top-up from /, "from "));
      if (e.reference) bits.push(e.reference);
      const fee = e.amount - r.difference;
      if (r.difference > 0 && fee > 0) bits.push(`${formatMoney(fee)} Paystack fee taken`);
    } else {
      const known = Object.entries(MODEL_LABEL).find(([k]) => model.includes(k))?.[1];
      title = known ? known[r.difference >= 0 ? 0 : 1] : r.difference >= 0 ? "Money added at Paystack" : "Money taken out at Paystack";
      if (!known && r.model) bits.push(r.model);
    }
    if (r.reason && !/^crest pay /i.test(r.reason) && !bits.includes(r.reason)) bits.push(r.reason);
    return { id: r.id, at: new Date(r.at), title, detail: bits.join(" · ") || null, amount: r.difference, balance: r.balance };
  });
}

/**
 * A short fingerprint of everything the wallet pages show. The live feed compares it every few seconds and the
 * page refreshes only when it changes.
 */
export async function walletStamp() {
  const [counts, last] = await Promise.all([
    prisma.walletEntry.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.walletEntry.findFirst({ orderBy: { id: "desc" }, select: { id: true } }),
  ]);
  const pending = counts.find((c) => c.status === "PENDING")?._count._all ?? 0;
  const parts = [last?.id ?? 0, ...counts.map((c) => `${c.status}:${c._count._all}`).sort()];
  if (paystackConfigured()) {
    const s = await paystackSnapshot();
    parts.push(`b:${s.balance ?? "x"}`, `l:${s.ledger?.[0]?.id ?? "x"}`);
  }
  return { stamp: parts.join("|"), pending };
}
