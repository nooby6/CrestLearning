import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { portalsFor } from "@/lib/roles";
import { syncWallet } from "@/lib/wallet-sync";
import { walletStamp } from "@/lib/wallet";

export const dynamic = "force-dynamic";

/**
 * The live wallet feed. Open wallet pages call this every few seconds: it settles anything Paystack has finished,
 * then returns a fingerprint of the wallet. The page reloads its data only when the fingerprint changes.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user?.active || !portalsFor(user).includes("admin")) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  await syncWallet();
  const s = await walletStamp();
  return NextResponse.json(s, { headers: { "Cache-Control": "no-store" } });
}
