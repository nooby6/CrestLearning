"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { assertRole } from "@/lib/auth";
import { formatMoney } from "@/lib/format";
import type { ActionResult } from "@/lib/validation";
import { isEnded, periodContaining, periodLabel, periodSummary, unpaidLessons, type PayPeriod } from "@/lib/payouts";
import { currentBalance, dropPaystackSnapshot, lockWallet, walletBalance, walletProvider } from "@/lib/wallet";
import { PaystackError, availableBalance, createRecipient, kenyanMobile, mpesaCharge, paystackRef, transfer, type Destination } from "@/lib/paystack";
import { syncWallet } from "@/lib/wallet-sync";

const refresh = () => {
  revalidatePath("/admin", "layout");
  revalidatePath("/teacher", "layout");
};

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");
const MoneyInput = z.object({
  amount: z.number({ invalid_type_error: "Enter an amount" }).positive("Enter an amount above zero").max(100_000_000, "That amount is too large"),
  method: z.enum(["MPESA", "BANK_TRANSFER", "CARD", "CASH"]),
  reference: z.string().trim().max(80).optional(),
  on: dateKey,
  note: z.string().trim().max(300).optional(),
});

/** The office records money that has reached the school's payment account. */
export async function addToWallet(input: z.input<typeof MoneyInput>): Promise<ActionResult> {
  const me = await assertRole("admin");
  if (walletProvider().connected) return { ok: false, error: "The wallet is the school’s Paystack balance now, so it updates by itself. Top up with M-Pesa, or move money in Paystack." };
  const p = MoneyInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const d = p.data;
  const cents = Math.round(d.amount * 100);
  await prisma.walletEntry.create({
    data: { kind: "DEPOSIT", amount: cents, method: d.method, reference: d.reference || null, note: d.note || null, occurredAt: new Date(`${d.on}T12:00:00+03:00`), createdById: me.id },
  });
  refresh();
  return { ok: true, message: `${formatMoney(cents)} added to the wallet` };
}

/** Money moved out of the wallet for something other than teacher pay (for example, back to the bank). */
export async function takeFromWallet(input: z.input<typeof MoneyInput>): Promise<ActionResult> {
  const me = await assertRole("admin");
  if (walletProvider().connected) return { ok: false, error: "The wallet is the school’s Paystack balance now, so it updates by itself. Top up with M-Pesa, or move money in Paystack." };
  const p = MoneyInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const d = p.data;
  if (!d.note) return { ok: false, error: "Say why the money is being taken out." };
  const cents = Math.round(d.amount * 100);
  try {
    await prisma.$transaction(async (tx) => {
      await lockWallet(tx);
      const balance = await walletBalance(tx);
      if (cents > balance) throw new Error(`The wallet only holds ${formatMoney(balance)}.`);
      await tx.walletEntry.create({
        data: { kind: "WITHDRAWAL", amount: -cents, method: d.method, reference: d.reference || null, note: d.note, occurredAt: new Date(`${d.on}T12:00:00+03:00`), createdById: me.id },
      });
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn’t take the money out." };
  }
  refresh();
  return { ok: true, message: `${formatMoney(cents)} taken out of the wallet` };
}

/**
 * Pays one teacher, from the wallet, for every held and unpaid lesson in the period. All or nothing:
 * the payment, its lessons and the wallet deduction are saved together, and only if the wallet can cover it.
 */
async function payTeacher(teacherId: string, name: string, period: PayPeriod, adminId: string): Promise<{ amount: number; sending: boolean }> {
  if (walletProvider().connected) return payTeacherThroughPaystack(teacherId, name, period, adminId);
  const amount = await prisma.$transaction(async (tx) => {
    await lockWallet(tx);
    const lessons = await unpaidLessons(period, teacherId);
    const amount = lessons.reduce((a, l) => a + l.amount, 0);
    if (!lessons.length || amount <= 0) return 0;
    const balance = await walletBalance(tx);
    if (amount > balance) throw new Error(`The wallet holds ${formatMoney(balance)}, which isn’t enough to pay ${name} ${formatMoney(amount)}. Add ${formatMoney(amount - balance)} first.`);
    const payout = await tx.teacherPayout.create({
      data: {
        teacherId,
        periodStart: new Date(period.start),
        periodEnd: new Date(period.end),
        sessionsHeld: lessons.length,
        minutesHeld: lessons.reduce((a, l) => a + l.minutes, 0),
        amount,
        status: "PAID",
        method: "WALLET",
        paidAt: new Date(),
        confirmedById: adminId,
      },
    });
    await tx.teacherPayoutItem.createMany({ data: lessons.map((l) => ({ payoutId: payout.id, sessionId: l.id, minutes: l.minutes, amount: l.amount })) });
    await tx.walletEntry.create({
      data: { kind: "TEACHER_PAYMENT", amount: -amount, payoutId: payout.id, note: `${name} · ${periodLabel(period)}`, createdById: adminId },
    });
    return amount;
  });
  return { amount, sending: false };
}

/** The teacher's Paystack recipient, created once from their payout details and kept until those change. */
async function recipientFor(teacherId: string, name: string) {
  const t = await prisma.teacher.findUnique({
    where: { id: teacherId },
    select: { payoutMethod: true, payoutPhone: true, payoutBankCode: true, payoutAccountName: true, payoutAccountNumber: true, paystackRecipient: true },
  });
  const phone = t?.payoutMethod === "MPESA" && t.payoutPhone ? kenyanMobile(t.payoutPhone) : null;
  const bank = t?.payoutMethod === "BANK" && t.payoutAccountNumber ? t : null;
  if (!phone && !bank) throw new Error(`Add where ${name} is paid (M-Pesa number or bank account) on their profile first.`);
  if (bank && !bank.payoutBankCode) throw new Error(`Choose ${name}’s bank again on their profile, from Paystack’s list of banks.`);
  const method = phone ? ("MPESA" as const) : ("BANK_TRANSFER" as const);
  if (t!.paystackRecipient) return { code: t!.paystackRecipient, method };
  const to: Destination = phone
    ? { kind: "MPESA", phone, name }
    : { kind: "BANK", account: bank!.payoutAccountNumber!, bankCode: bank!.payoutBankCode!, name: bank!.payoutAccountName || name };
  let code: string;
  try {
    code = await createRecipient(to);
  } catch (err) {
    throw new Error(err instanceof PaystackError ? `Paystack couldn’t use ${name}’s payment details: ${err.message}` : "Couldn’t reach Paystack. Nothing was sent; try again.");
  }
  await prisma.teacher.update({ where: { id: teacherId }, data: { paystackRecipient: code } });
  return { code, method };
}

/**
 * With Paystack connected the money really moves. The payment is reserved in the portal first, under a reference
 * the portal makes, so it can't be paid twice; then Paystack sends it to the teacher's M-Pesa or bank account.
 * It shows as "sending" until Paystack confirms it.
 */
async function payTeacherThroughPaystack(teacherId: string, name: string, period: PayPeriod, adminId: string) {
  const recipient = await recipientFor(teacherId, name);

  const reserved = await prisma.$transaction(async (tx) => {
    await lockWallet(tx);
    const lessons = await unpaidLessons(period, teacherId);
    const amount = lessons.reduce((a, l) => a + l.amount, 0);
    if (!lessons.length || amount <= 0) return null;
    if (amount < 1_000) throw new Error("The amount is below the KES 10 minimum for a transfer.");
    // Paystack's own balance, less payments reserved here that Paystack hasn't acknowledged yet.
    const live = await availableBalance().catch(() => {
      throw new Error("Couldn’t check the Paystack balance. Nothing was sent; try again.");
    });
    const unacknowledged = await tx.walletEntry.aggregate({ _sum: { amount: true }, where: { status: "PENDING", provider: "paystack", kind: "TEACHER_PAYMENT", paystackId: null } });
    const balance = live + (unacknowledged._sum.amount ?? 0);
    if (amount > balance) throw new Error(`The wallet holds ${formatMoney(balance)}, which isn’t enough to pay ${name} ${formatMoney(amount)}. Add ${formatMoney(amount - balance)} first.`);
    const payout = await tx.teacherPayout.create({
      data: {
        teacherId,
        periodStart: new Date(period.start),
        periodEnd: new Date(period.end),
        sessionsHeld: lessons.length,
        minutesHeld: lessons.reduce((a, l) => a + l.minutes, 0),
        amount,
        status: "APPROVED",
        method: "WALLET",
        confirmedById: adminId,
      },
    });
    await tx.teacherPayoutItem.createMany({ data: lessons.map((l) => ({ payoutId: payout.id, sessionId: l.id, minutes: l.minutes, amount: l.amount })) });
    const entry = await tx.walletEntry.create({
      data: { kind: "TEACHER_PAYMENT", amount: -amount, payoutId: payout.id, status: "PENDING", provider: "paystack", method: recipient.method, note: `${name} · ${periodLabel(period)}`, createdById: adminId },
    });
    const reference = paystackRef("pay", entry.id);
    await tx.walletEntry.update({ where: { id: entry.id }, data: { providerRef: reference } });
    return { amount, payoutId: payout.id, entryId: entry.id, reference };
  }, { timeout: 20_000 });
  if (!reserved) return { amount: 0, sending: false };

  try {
    const t = await transfer({ recipient: recipient.code, amountCents: reserved.amount, reference: reserved.reference, reason: `Crest pay ${periodLabel(period)}` });
    if (t.id) await prisma.walletEntry.update({ where: { id: reserved.entryId }, data: { paystackId: t.id } });
    dropPaystackSnapshot();
  } catch (err) {
    if (!(err instanceof PaystackError)) {
      // No answer: Paystack may have the transfer. It stays "sending" and the next check settles it by reference.
      return { amount: reserved.amount, sending: true };
    }
    // Paystack refused it, so nothing was sent: undo the reservation so the lessons show as owed again.
    await prisma.$transaction([
      prisma.walletEntry.update({ where: { id: reserved.entryId }, data: { status: "FAILED", note: `${name} · not sent: ${err.message}`.slice(0, 300) } }),
      prisma.teacherPayout.delete({ where: { id: reserved.payoutId } }),
    ]);
    throw new Error(`Paystack: ${err.message}`);
  }
  return { amount: reserved.amount, sending: true };
}

const PayInput = z.object({ teacherId: z.string().min(1), periodStart: dateKey });

export async function payFromWallet(input: z.input<typeof PayInput>): Promise<ActionResult> {
  const me = await assertRole("admin");
  const p = PayInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const period = periodContaining(p.data.periodStart);
  if (period.start !== p.data.periodStart) return { ok: false, error: "That isn’t the start of a pay period." };
  const teacher = await prisma.user.findUnique({ where: { id: p.data.teacherId }, select: { firstName: true, lastName: true, teacher: { select: { hourlyRate: true } } } });
  if (!teacher?.teacher) return { ok: false, error: "Teacher not found." };
  if (!teacher.teacher.hourlyRate) return { ok: false, error: "This teacher’s hourly rate isn’t set, so there’s nothing to pay. Set it on their profile first." };
  const name = `${teacher.firstName} ${teacher.lastName}`;
  try {
    const r = await payTeacher(p.data.teacherId, name, period, me.id);
    if (!r.amount) return { ok: false, error: "Nothing is owed for this period. It may already have been paid." };
    refresh();
    return { ok: true, message: r.sending ? `Sending ${formatMoney(r.amount)} to ${name} through Paystack` : `${formatMoney(r.amount)} paid to ${name} from the wallet` };
  } catch (e) {
    return { ok: false, error: e instanceof Error && !e.message.includes("Unique constraint") ? e.message : "Some of these lessons were just paid. Refresh and check." };
  }
}

/** Pays everyone owed for an ended period, if the wallet can cover the whole amount. */
export async function payAllFromWallet(periodStart: string): Promise<ActionResult> {
  const me = await assertRole("admin");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart)) return { ok: false, error: "Choose a pay period." };
  const period = periodContaining(periodStart);
  if (!isEnded(period)) return { ok: false, error: "This period hasn’t ended yet. Pay teachers once it has." };
  const rows = (await periodSummary(period)).filter((r) => r.owed > 0 && r.hourlyRate > 0);
  if (!rows.length) return { ok: false, error: "Nobody is owed anything for this period." };
  const total = rows.reduce((a, r) => a + r.owed, 0);
  const { amount: balance } = walletProvider().connected ? { amount: await availableBalance().catch(() => null) } : await currentBalance();
  if (balance === null) return { ok: false, error: "Couldn’t check the Paystack balance. Nothing was sent; try again." };
  if (total > balance) return { ok: false, error: `Paying everyone needs ${formatMoney(total)}, but the wallet holds ${formatMoney(balance)}. Add ${formatMoney(total - balance)} first.` };

  let paid = 0;
  let count = 0;
  const failed: string[] = [];
  for (const r of rows) {
    try {
      const res = await payTeacher(r.teacherId, r.name, period, me.id);
      if (res.amount) {
        paid += res.amount;
        count++;
      }
    } catch (e) {
      failed.push(`${r.name} (${e instanceof Error ? e.message : "error"})`);
    }
  }
  refresh();
  if (failed.length) return { ok: false, error: `Paid ${count} ${count === 1 ? "teacher" : "teachers"} (${formatMoney(paid)}). Not paid: ${failed.join(", ")}. Refresh and try them again.` };
  return {
    ok: true,
    message: walletProvider().connected
      ? `Sending ${formatMoney(paid)} to ${count} ${count === 1 ? "teacher" : "teachers"} through Paystack`
      : `${formatMoney(paid)} paid to ${count} ${count === 1 ? "teacher" : "teachers"} from the wallet`,
  };
}

const DetailsInput = z
  .object({
    teacherId: z.string().min(1),
    method: z.enum(["MPESA", "BANK", ""]),
    phone: z.string().trim().max(20).optional(),
    bank: z.string().trim().max(80).optional(),
    accountName: z.string().trim().max(120).optional(),
    accountNumber: z.string().trim().max(40).optional(),
    bankCode: z.string().trim().max(10).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.method === "MPESA" && !/^(?:\+?254|0)?7\d{8}$|^(?:\+?254|0)?1\d{8}$/.test((d.phone ?? "").replace(/\s/g, "")))
      ctx.addIssue({ code: "custom", message: "Enter the teacher’s M-Pesa number, e.g. 0712 345 678" });
    if (d.method === "BANK" && (!d.bank || !d.accountName || !d.accountNumber)) ctx.addIssue({ code: "custom", message: "Add the bank, account name and account number" });
  });

/** Where a teacher's pay is sent. Visible to the office only. */
export async function saveTeacherPayoutDetails(input: z.input<typeof DetailsInput>): Promise<ActionResult> {
  await assertRole("admin");
  const p = DetailsInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const d = p.data;
  const phone = d.phone?.replace(/\s/g, "") || null;
  await prisma.teacher.update({
    where: { id: d.teacherId },
    data: {
      payoutMethod: d.method || null,
      payoutPhone: d.method === "MPESA" ? phone : null,
      payoutBank: d.method === "BANK" ? d.bank || null : null,
      payoutAccountName: d.method === "BANK" ? d.accountName || null : null,
      payoutAccountNumber: d.method === "BANK" ? d.accountNumber || null : null,
      payoutBankCode: d.method === "BANK" ? d.bankCode || null : null,
      // New details need a new Paystack recipient.
      paystackRecipient: null,
    },
  });
  refresh();
  return { ok: true, message: "Payment details saved" };
}

const TopUpInput = z.object({
  amount: z.number({ invalid_type_error: "Enter an amount" }).int("Use whole shillings").min(10, "The minimum is KES 10").max(250_000, "M-Pesa allows up to KES 250,000 per payment"),
  phone: z.string().trim().min(9, "Enter the M-Pesa number that will pay"),
});

/** Sends an M-Pesa prompt to the phone; once paid, the money is in the school's Paystack balance and the wallet. */
export async function topUpWithMpesa(input: z.input<typeof TopUpInput>): Promise<ActionResult> {
  const me = await assertRole("admin");
  if (!walletProvider().connected) return { ok: false, error: "Paystack isn’t connected yet." };
  const p = TopUpInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const phone = kenyanMobile(p.data.phone);
  if (!phone) return { ok: false, error: "Enter a Kenyan M-Pesa number, e.g. 0712 345 678" };
  const entry = await prisma.walletEntry.create({
    data: { kind: "DEPOSIT", amount: p.data.amount * 100, method: "MPESA", status: "PENDING", provider: "paystack", note: `M-Pesa top-up from ${phone}`, createdById: me.id },
  });
  const reference = paystackRef("topup", entry.id);
  await prisma.walletEntry.update({ where: { id: entry.id }, data: { providerRef: reference } });
  try {
    // Paystack sends its receipt to this address.
    const email = me.email || process.env.PAYSTACK_RECEIPT_EMAIL || "payments@crestlearning.co.ke";
    await mpesaCharge({ amountCents: p.data.amount * 100, phone, email, reference });
  } catch (err) {
    if (err instanceof PaystackError) {
      await prisma.walletEntry.update({ where: { id: entry.id }, data: { status: "FAILED", note: `M-Pesa top-up from ${phone} · ${err.message}`.slice(0, 300) } });
      return { ok: false, error: `Paystack: ${err.message}` };
    }
    // No answer: the prompt may still arrive. The entry stays waiting and the next check settles it.
    refresh();
    return { ok: true, message: "Paystack didn’t answer straight away. If the prompt arrives, pay it; the wallet updates once it’s confirmed." };
  }
  refresh();
  return { ok: true, message: `M-Pesa prompt sent to ${phone}. The money shows here once it’s paid.` };
}

/** "Check now": settles anything Paystack has finished. */
export async function checkWalletStatus(): Promise<ActionResult> {
  await assertRole("admin");
  const r = await syncWallet({ force: true });
  dropPaystackSnapshot();
  refresh();
  return { ok: true, message: r.settled ? `${r.settled} ${r.settled === 1 ? "payment" : "payments"} updated` : "Nothing new from Paystack yet" };
}
