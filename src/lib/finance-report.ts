import "server-only";
import prisma from "./prisma";
import { dateKey, keyToUtcStart } from "./schedule";
import { providerLabel } from "./finance";

/**
 * Money in and money out for one calendar year (Nairobi time), for the office overview.
 *  • Collected: every successful fee payment, by the day it was paid. Each payment is shared across its
 *    invoice's lines in proportion, so it can be broken down by what was billed (fee plans, group lessons).
 *  • Spent: what the portal records leaving the school: teacher pay marked paid (by the day it was paid,
 *    through the wallet or any other way) and money taken out of the school wallet.
 * Amounts in KES cents.
 */

export type Slice = { label: string; amount: number; detail?: string };
export type MonthRow = { key: string; label: string; collected: number; spent: number };

export type YearReport = {
  year: number;
  months: MonthRow[];
  collected: number;
  spent: number;
  income: Slice[];
  methods: Slice[];
  spending: Slice[];
  firstYear: number;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const add = (m: Map<string, Slice>, label: string, amount: number, detail?: string) => {
  const cur = m.get(label) ?? { label, amount: 0, detail };
  cur.amount += amount;
  m.set(label, cur);
};
const sorted = (m: Map<string, Slice>) =>
  Array.from(m.values())
    .filter((s) => Math.round(s.amount) !== 0)
    .map((s) => ({ ...s, amount: Math.round(s.amount) }))
    .sort((a, b) => b.amount - a.amount);

/** "Monthly tuition — December 2026" → "Monthly tuition". */
const lineName = (description: string) => description.split(" — ")[0].trim() || "Other fees";

export async function yearReport(year: number): Promise<YearReport> {
  const from = keyToUtcStart(`${year}-01-01`);
  const to = keyToUtcStart(`${year + 1}-01-01`);
  const [payments, payouts, withdrawals, firstPayment] = await Promise.all([
    prisma.payment.findMany({
      where: { status: "SUCCEEDED", paidAt: { gte: from, lt: to } },
      select: {
        amount: true,
        paidAt: true,
        provider: true,
        invoice: {
          select: {
            feePlan: { select: { name: true } },
            lines: { select: { description: true, amount: true, enrollment: { select: { group: { select: { name: true } } } } } },
          },
        },
      },
    }),
    prisma.teacherPayout.findMany({
      where: { status: "PAID", paidAt: { gte: from, lt: to } },
      select: { amount: true, paidAt: true, teacher: { select: { user: { select: { firstName: true, lastName: true } } } } },
    }),
    prisma.walletEntry.findMany({
      where: { kind: "WITHDRAWAL", status: "COMPLETED", occurredAt: { gte: from, lt: to } },
      select: { amount: true, occurredAt: true, note: true },
    }),
    prisma.payment.findFirst({ where: { status: "SUCCEEDED", paidAt: { not: null } }, orderBy: { paidAt: "asc" }, select: { paidAt: true } }),
  ]);

  const months: MonthRow[] = MONTHS.map((label, i) => ({ key: `${year}-${String(i + 1).padStart(2, "0")}`, label, collected: 0, spent: 0 }));
  const month = (d: Date) => months[Number(dateKey(d).slice(5, 7)) - 1];

  const income = new Map<string, Slice>();
  const methods = new Map<string, Slice>();
  for (const p of payments) {
    month(p.paidAt!).collected += p.amount;
    add(methods, providerLabel(p.provider), p.amount);
    const lines = p.invoice.lines.filter((l) => l.amount > 0);
    const billed = lines.reduce((a, l) => a + l.amount, 0);
    if (!billed) {
      add(income, p.invoice.feePlan?.name ?? "Other fees", p.amount);
      continue;
    }
    // Share the payment across what the invoice billed for.
    for (const l of lines) {
      const share = (p.amount * l.amount) / billed;
      if (l.enrollment?.group) add(income, `Group lessons · ${l.enrollment.group.name}`, share);
      else add(income, lineName(l.description), share);
    }
  }

  const spending = new Map<string, Slice>();
  for (const x of payouts) {
    month(x.paidAt!).spent += x.amount;
    add(spending, `Teacher pay · ${x.teacher.user.firstName} ${x.teacher.user.lastName}`, x.amount);
  }
  for (const w of withdrawals) {
    month(w.occurredAt).spent += Math.abs(w.amount);
    add(spending, "Taken out of the school wallet", Math.abs(w.amount));
  }

  return {
    year,
    months,
    collected: payments.reduce((a, p) => a + p.amount, 0),
    spent: months.reduce((a, m) => a + m.spent, 0),
    income: sorted(income),
    methods: sorted(methods),
    spending: sorted(spending),
    firstYear: firstPayment?.paidAt ? Number(dateKey(firstPayment.paidAt).slice(0, 4)) : year,
  };
}
