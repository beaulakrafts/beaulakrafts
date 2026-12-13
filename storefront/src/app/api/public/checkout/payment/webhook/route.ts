import { db } from "@/lib/db";
import { REFUND_RECONCILIATION_READY } from "@/lib/razorpay";
import { handleGatedRazorpayWebhook } from "@/lib/razorpay-request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleGatedRazorpayWebhook(
    request, db, process.env.RAZORPAY_WEBHOOK_SECRET ?? "",
    REFUND_RECONCILIATION_READY && process.env.RAZORPAY_WEBHOOK_ENABLED === "true",
  );
}
