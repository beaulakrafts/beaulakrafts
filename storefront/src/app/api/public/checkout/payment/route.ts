import { db } from "@/lib/db";
import { isSameOrigin, originRejected } from "@/lib/admin-api";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { RazorpayClient, RazorpayUnavailable, REFUND_RECONCILIATION_READY } from "@/lib/razorpay";
import { handleRazorpayGuestRequest } from "@/lib/razorpay-request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  if (!REFUND_RECONCILIATION_READY ||
      process.env.CHECKOUT_ORDER_CREATION_ENABLED !== "true" ||
      process.env.CHECKOUT_PAYMENT_ENABLED !== "true" ||
      process.env.RAZORPAY_WEBHOOK_ENABLED !== "true") {
    return Response.json({ error: "Payment is not available." }, { status: 503 });
  }
  const limited = await checkoutRateLimitResponse(request, db, "order");
  if (limited) return limited;
  const keyId = process.env.RAZORPAY_KEY_ID ?? "";
  const keySecret = process.env.RAZORPAY_KEY_SECRET ?? "";
  try {
    return await handleRazorpayGuestRequest(request, db, true, keyId, keySecret, new RazorpayClient(keyId, keySecret));
  } catch (error) {
    if (!(error instanceof RazorpayUnavailable)) console.error("Payment configuration failed.");
    return Response.json({ error: "Payment is temporarily unavailable." }, { status: 503 });
  }
}
