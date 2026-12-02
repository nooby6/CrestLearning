import { NextResponse } from "next/server";
import { PaystackError, PaystackNetworkError, availableBalance, paystackConfigured, paystackTestMode, paystackWebhookReady } from "@/lib/paystack";

export const dynamic = "force-dynamic";

/** Is the payment provider set up and answering? Returns yes/no only: no balances, no keys. */
export async function GET() {
  if (!paystackConfigured()) return NextResponse.json({ provider: "paystack", configured: false });
  let reachable = false;
  let problem: string | null = null;
  try {
    await availableBalance();
    reachable = true;
  } catch (e) {
    problem =
      e instanceof PaystackError
        ? `Paystack rejected the request: ${e.message}`
        : e instanceof PaystackNetworkError
          ? `Couldn’t reach Paystack (${e.message})`
          : "Couldn’t reach Paystack";
  }
  return NextResponse.json({ provider: "paystack", configured: true, mode: paystackTestMode() ? "test" : "live", reachable, webhook: paystackWebhookReady(), problem });
}
