import { db } from "@/lib/db";
import { isSameOrigin, originRejected } from "@/lib/admin-api";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { configuredDelhivery } from "@/lib/delhivery-config";
import { handleShippingRateRequest } from "@/lib/shipping-rate-request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  const enabled = process.env.CHECKOUT_ORDER_CREATION_ENABLED === "true";
  if (enabled) {
    const limited = await checkoutRateLimitResponse(request, db, "validate");
    if (limited) return limited;
  }
  return handleShippingRateRequest(request, db, enabled, configuredDelhivery);
}
