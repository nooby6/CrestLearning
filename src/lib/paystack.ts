import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Paystack API client for Kenya (https://paystack.com/docs). Plain fetch, no SDK.
 * Works with a secret key (sk_…) or a restricted key (rk_…) that has the permissions listed in .env.example.
 * Test keys (…_test_…) move no real money; live keys (…_live_…) do. The mode follows the key.
 * The secret key comes only from the environment and is never sent to the browser.
 * Amounts are in the smallest unit (KES cents), the same unit the portal stores.
 */

/** Keys pasted from a dashboard often carry spaces or invisible characters (e.g. a zero-width space); drop them. */
export const cleanKey = (v: string | undefined) => (v ?? "").replace(/[\s​-‍⁠﻿]/g, "");
const secret = () => cleanKey(process.env.PAYSTACK_SECRET_KEY);

export const paystackConfigured = () => /^(sk|rk)_(test|live)_/.test(secret());
export const paystackTestMode = () => !/^(sk|rk)_live_/.test(secret());
/** Webhook signing secret (whsec_…) from Paystack's API configuration page. */
const webhookSecret = () => cleanKey(process.env.PAYSTACK_WEBHOOK_SECRET);
export const paystackWebhookReady = () => webhookSecret().startsWith("whsec_") || /^sk_/.test(secret());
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
  if (res.status === 403) {
    console.error("[paystack] forbidden", method, path, text.slice(0, 200));
    throw new PaystackError(`The Paystack key isn’t allowed to do this (${method} ${path.split("?")[0]}). Add the missing permission to the restricted key in Paystack.`, 403);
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

export type ChargeOutcome = { done: false } | { done: true; ok: true; receipt: string | null; id: string | null } | { done: true; ok: false; reason: string; missing?: boolean };

/** Where a top-up stands. A reference Paystack has never seen counts as not paid (Paystack answers 400 "not found" for these). */
export async function verifyCharge(reference: string): Promise<ChargeOutcome> {
  try {
    const r = await call<{ id?: number; status: string; gateway_response?: string; receipt_number?: string | null }>(`/transaction/verify/${encodeURIComponent(reference)}`, { method: "GET" });
    const s = r.data.status;
    if (s === "success") return { done: true, ok: true, receipt: r.data.receipt_number ?? null, id: r.data.id != null ? String(r.data.id) : null };
    if (["failed", "abandoned", "reversed"].includes(s)) return { done: true, ok: false, reason: r.data.gateway_response || "Not paid" };
    return { done: false };
  } catch (e) {
    if (e instanceof PaystackError && (e.status === 404 || /not found/i.test(e.message))) return { done: true, ok: false, reason: "Paystack has no record of this payment", missing: true };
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
  const r = await call<{ id?: number; status: string; transfer_code: string }>("/transfer", {
    body: { source: "balance", amount: input.amountCents, currency: "KES", recipient: input.recipient, reference: input.reference, reason: input.reason.slice(0, 100) },
  });
  if (r.data.status === "otp")
    throw new PaystackError("Paystack is asking for an OTP on transfers. Turn off OTP for transfers in the Paystack dashboard (Settings, Preferences), then try again.", 400);
  return { status: r.data.status, transferCode: r.data.transfer_code, id: r.data.id != null ? String(r.data.id) : null };
}

export type TransferOutcome = { done: false; id?: string | null } | { done: true; ok: true; reference: string | null; id: string | null } | { done: true; ok: false; reason: string; missing?: boolean; id?: string | null };

/** Where a payout stands. A reference Paystack has never seen means nothing was sent. */
export async function verifyTransfer(reference: string): Promise<TransferOutcome> {
  try {
    const r = await call<{ id?: number; status: string; transfer_code?: string; reason?: string; failures?: unknown }>(`/transfer/verify/${encodeURIComponent(reference)}`, { method: "GET" });
    const s = r.data.status;
    const id = r.data.id != null ? String(r.data.id) : null;
    if (s === "success") return { done: true, ok: true, reference: r.data.transfer_code ?? reference, id };
    if (["failed", "reversed", "abandoned", "rejected", "blocked"].includes(s)) return { done: true, ok: false, reason: `Paystack: transfer ${s}`, id };
    return { done: false, id };
  } catch (e) {
    if (e instanceof PaystackError && (e.status === 404 || /not found/i.test(e.message))) return { done: true, ok: false, reason: "Paystack has no record of this transfer, so nothing was sent", missing: true };
    throw e;
  }
}

/* ------------------------------------------------------------------ balance history */

export type LedgerRow = { id: string; at: string; difference: number; balance: number; reason: string; model: string; modelRow: string | null };

/** Every change to the school's Paystack balance, newest first, exactly as Paystack records it (KES only). */
export async function balanceLedger(opts: { perPage?: number; page?: number } = {}): Promise<{ rows: LedgerRow[]; pages: number }> {
  const q = new URLSearchParams({ perPage: String(opts.perPage ?? 50), page: String(opts.page ?? 1) });
  const r = await call<
    { id: number; createdAt: string; difference: number; balance: number; reason?: string | null; model_responsible?: string | null; model_row?: number | null; currency?: string; domain?: string }[]
  >(`/balance/ledger?${q}`, { method: "GET" });
  const live = !paystackTestMode();
  const rows = r.data
    .filter((x) => (!x.currency || x.currency === "KES") && (!x.domain || (x.domain === "live") === live))
    .map((x) => ({
      id: String(x.id),
      at: x.createdAt,
      difference: Number(x.difference) || 0,
      balance: Number(x.balance) || 0,
      reason: (x.reason ?? "").trim(),
      model: (x.model_responsible ?? "").trim(),
      modelRow: x.model_row != null ? String(x.model_row) : null,
    }))
    .sort((a, b) => +new Date(b.at) - +new Date(a.at) || Number(b.id) - Number(a.id));
  const meta = (r as unknown as { meta?: { pageCount?: number } }).meta;
  return { rows, pages: meta?.pageCount ?? 1 };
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

/**
 * Checks that a webhook really came from Paystack.
 * Current scheme: `Paystack-Signature: t=<unix seconds>,v1=<key id>:<hex>` (one v1 per active signing secret),
 * an HMAC-SHA512 of "<t>.<raw body>" keyed with the webhook signing secret (whsec_…), within 5 minutes.
 * Older scheme, only with a full secret key: `X-Paystack-Signature`, an HMAC-SHA512 of the raw body.
 */
export function validWebhook(rawBody: string, headers: Headers, now = Date.now()) {
  const hook = webhookSecret();
  const header = headers.get("paystack-signature");
  if (hook.startsWith("whsec_") && header) {
    let t: string | null = null;
    const sigs: string[] = [];
    for (const part of header.split(",")) {
      const i = part.indexOf("=");
      if (i < 0) continue;
      const k = part.slice(0, i).trim();
      const v = part.slice(i + 1).trim();
      if (k === "t") {
        if (t !== null) return false;
        t = v;
      } else if (k === "v1") sigs.push(v.includes(":") ? v.slice(v.indexOf(":") + 1) : v);
    }
    if (!t || !/^\d+$/.test(t) || Math.abs(now / 1000 - Number(t)) > 300) return false;
    const expected = createHmac("sha512", hook).update(`${t}.`).update(rawBody).digest("hex");
    return sigs.some((sig) => same(sig.toLowerCase(), expected));
  }
  const legacy = headers.get("x-paystack-signature");
  if (legacy && /^sk_/.test(secret())) return same(legacy.toLowerCase(), createHmac("sha512", secret()).update(rawBody).digest("hex"));
  return false;
}

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
