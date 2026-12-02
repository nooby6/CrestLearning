import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { syncWallet } from "@/lib/wallet-sync";
import { dropPaystackSnapshot } from "@/lib/wallet";
import { validWebhook } from "@/lib/paystack";

export const dynamic = "force-dynamic";

/**
 * Paystack calls this when a top-up or teacher payment changes state (charge.success, transfer.success,
 * transfer.failed, transfer.reversed). The signature must match the webhook signing secret, and even then the body is not
 * trusted on its own: the matching entry is re-checked with Paystack by its reference before anything changes.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!validWebhook(raw, req.headers)) return NextResponse.json({ ok: false }, { status: 401 });

  let ref: string | null = null;
  try {
    const body = JSON.parse(raw) as { event?: string; data?: { reference?: unknown } };
    ref = typeof body.data?.reference === "string" ? body.data.reference : null;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  // Anything Paystack tells us about can change the balance, so the next look at the wallet asks Paystack afresh.
  dropPaystackSnapshot();
  if (ref && (await prisma.walletEntry.count({ where: { provider: "paystack", providerRef: ref, status: "PENDING" } }))) await syncWallet({ ref });
  // Always 200 for a signed event, so Paystack doesn't keep retrying ones the portal doesn't use.
  return NextResponse.json({ ok: true });
}
