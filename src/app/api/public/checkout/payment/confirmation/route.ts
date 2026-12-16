import { db } from "@/lib/db";
import { isSameOrigin, originRejected } from "@/lib/admin-api";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { handlePaymentConfirmation } from "@/lib/payment-confirmation-request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  const limited = await checkoutRateLimitResponse(request, db, "order");
  if (limited) return limited;
  return handlePaymentConfirmation(request, db, true);
}
