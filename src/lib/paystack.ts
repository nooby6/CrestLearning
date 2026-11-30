import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Paystack API client for Kenya (https://paystack.com/docs). Plain fetch, no SDK.
 * Test keys (sk_test_…) move no real money; live keys (sk_live_…) do. The mode follows the key.
 * The secret key comes only from the environment and is never sent to the browser.
 * Amounts are in the smallest unit (KES cents), the same unit the portal stores.
 */

/** Keys pasted from a dashboard often carry spaces or invisible characters (e.g. a zero-width space); drop them. */
export const cleanKey = (v: string | undefined) => (v ?? "").replace(/[\s​-‍⁠﻿]/g, "");
const secret = () => cleanKey(process.env.PAYSTACK_SECRET_KEY);

export const paystackConfigured = () => /^sk_(test|live)_/.test(secret());
export const paystackTestMode = () => !secret().startsWith("sk_live_");
// PAYSTACK_BASE_URL is only for local testing against a stand-in server.
const base = () => process.env.PAYSTACK_BASE_URL || "https://api.paystack.co";

/** Paystack answered and said no. The message is Paystack's own, safe to show the office. */
export class PaystackError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
/** The request never got an answer (DNS, TLS, timeout): Paystack may or may not have received it. */
export class PaystackNetworkError extends Error {}

type Envelope<T> = { status: boolean; message?: string; data: T; meta?: { next?: string | null } };

async function call<T>(path: string, init: { method?: "GET" | "POST"; body?: Record<string, unknown> } = {}): Promise<Envelope<T>> {
  const method = init.method ?? "POST";
  let res: Response;
  try {
    res = await fetch(base() + path, {
      method,
      headers: { Authorization: `Bearer ${secret()}`, "Content-Type": "application/json" },
      body: method === "POST" ? JSON.stringify(init.body ?? {}) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
    const why = cause?.code || cause?.message || (err instanceof Error ? `${err.name}: ${err.message}` : "unknown");
    console.error("[paystack] network", method, path, why);
    throw new PaystackNetworkError(why);
  }
  const text = await res.text();
  let data: Envelope<T> | null = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok || !data?.status) {
    console.error("[paystack]", method, path, res.status, text.slice(0, 400));
    throw new PaystackError(data?.message || `Paystack returned an error (${res.status}).`, res.status);
  }
  return data;
}

/** 07xx / 01xx / 254… / +254… → +2547xxxxxxxx. Null when it isn't a Kenyan mobile number. */
export function kenyanMobile(phone: string) {
  const d = phone.replace(/\D/g, "");
  if (/^0[17]\d{8}$/.test(d)) return `+254${d.slice(1)}`;
  if (/^254[17]\d{8}$/.test(d)) return `+${d}`;
  if (/^[17]\d{8}$/.test(d)) return `+254${d}`;
  return null;
}

/**
 * A reference the portal makes before calling Paystack, so a payment can always be looked up and never paid twice.
 * Lowercase letters, digits and dashes, at least 16 characters (Paystack's rule for transfers), e.g. crest-pay-42-9f3a61c0.
 */
export const paystackRef = (kind: "topup" | "pay", id: number | string) => `crest-${kind}-${String(id).toLowerCase().replace(/[^a-z0-9_-]/g, "")}-${randomBytes(4).toString("hex")}`;

/* ------------------------------------------------------------------ balance */

/** Money available in the school's Paystack KES balance, in KES cents. */
export async function availableBalance(): Promise<number> {
  const r = await call<{ currency: string; balance: number }[]>("/balance", { method: "GET" });
  return r.data.find((b) => b.currency === "KES")?.balance ?? 0;
}

/* ------------------------------------------------------------------ top-ups (M-Pesa STK push) */

/** Sends an M-Pesa prompt to the phone. Once paid, the money lands in the school's Paystack balance. */
export async function mpesaCharge(input: { amountCents: number; phone: string; email: string; reference: string }) {
  const r = await call<{ reference: string; status: string; display_text?: string }>("/charge", {
    body: {
      email: input.email,
      amount: input.amountCents,
      currency: "KES",
      reference: input.reference,
      mobile_money: { phone: input.phone, provider: "mpesa" },
      metadata: { purpose: "Crest wallet top-up" },
    },
  });
  return { status: r.data.status, message: r.data.display_text ?? null };
}

export type ChargeOutcome = { done: false } | { done: true; ok: true; receipt: string | null } | { done: true; ok: false; reason: string; missing?: boolean };

/** Where a top-up stands. A reference Paystack has never seen counts as not paid. */
export async function verifyCharge(reference: string): Promise<ChargeOutcome> {
  try {
    const r = await call<{ status: string; gateway_response?: string; receipt_number?: string | null }>(`/transaction/verify/${encodeURIComponent(reference)}`, { method: "GET" });
    const s = r.data.status;
    if (s === "success") return { done: true, ok: true, receipt: r.data.receipt_number ?? null };
    if (["failed", "abandoned", "reversed"].includes(s)) return { done: true, ok: false, reason: r.data.gateway_response || "Not paid" };
    return { done: false };
  } catch (e) {
    if (e instanceof PaystackError && e.status === 404) return { done: true, ok: false, reason: "Paystack has no record of this payment", missing: true };
    throw e;
  }
}

/* ------------------------------------------------------------------ teacher payouts (transfers) */

export type Destination = { kind: "MPESA"; phone: string; name: string } | { kind: "BANK"; account: string; bankCode: string; name: string };

/** Registers where money goes (an M-Pesa number or a Kenyan bank account) and returns Paystack's recipient code. */
export async function createRecipient(to: Destination): Promise<string> {
  const body =
    to.kind === "MPESA"
      ? { type: "mobile_money", name: to.name, account_number: to.phone.replace(/^\+254/, "0"), bank_code: "MPESA", currency: "KES" }
      : { type: "kepss", name: to.name, account_number: to.account.replace(/\s+/g, ""), bank_code: to.bankCode, currency: "KES" };
  const r = await call<{ recipient_code: string }>("/transferrecipient", { body });
  return r.data.recipient_code;
}

/** Sends money from the school's Paystack balance. The reference makes a retry safe: Paystack won't pay it twice. */
export async function transfer(input: { recipient: string; amountCents: number; reference: string; reason: string }) {
  const r = await call<{ status: string; transfer_code: string }>("/transfer", {
    body: { source: "balance", amount: input.amountCents, currency: "KES", recipient: input.recipient, reference: input.reference, reason: input.reason.slice(0, 100) },
  });
  if (r.data.status === "otp")
    throw new PaystackError("Paystack is asking for an OTP on transfers. Turn off OTP for transfers in the Paystack dashboard (Settings, Preferences), then try again.", 400);
  return { status: r.data.status, transferCode: r.data.transfer_code };
}

export type TransferOutcome = { done: false } | { done: true; ok: true; reference: string | null } | { done: true; ok: false; reason: string; missing?: boolean };

/** Where a payout stands. A reference Paystack has never seen means nothing was sent. */
export async function verifyTransfer(reference: string): Promise<TransferOutcome> {
  try {
    const r = await call<{ status: string; transfer_code?: string; reason?: string; failures?: unknown }>(`/transfer/verify/${encodeURIComponent(reference)}`, { method: "GET" });
    const s = r.data.status;
    if (s === "success") return { done: true, ok: true, reference: r.data.transfer_code ?? reference };
    if (["failed", "reversed", "abandoned", "rejected", "blocked"].includes(s)) return { done: true, ok: false, reason: `Paystack: transfer ${s}` };
    return { done: false };
  } catch (e) {
    if (e instanceof PaystackError && e.status === 404) return { done: true, ok: false, reason: "Paystack has no record of this transfer, so nothing was sent", missing: true };
    throw e;
  }
}

/** Kenyan banks Paystack can pay into (bank accounts only; M-Pesa is chosen separately). */
export async function bankCodes(): Promise<{ name: string; code: string }[]> {
  const r = await call<{ name: string; code: string; type?: string; active?: boolean; currency?: string }[]>("/bank?currency=KES&perPage=200", { method: "GET" });
  return r.data
    .filter((b) => b.active !== false && b.type !== "mobile_money" && b.type !== "mobile_money_business")
    .map((b) => ({ name: b.name, code: String(b.code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* ------------------------------------------------------------------ webhooks */

/** Paystack signs each webhook with HMAC-SHA512 of the raw body, keyed with the secret key. */
export function validSignature(rawBody: string, signature: string | null) {
  if (!signature || !paystackConfigured()) return false;
  const expected = createHmac("sha512", secret()).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
