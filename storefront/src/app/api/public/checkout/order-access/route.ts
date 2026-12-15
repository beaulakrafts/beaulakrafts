import { db } from "@/lib/db";
import { isSameOrigin, originRejected } from "@/lib/admin-api";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { handleGuestShippingRequest } from "@/lib/guest-shipping-request";
import { configuredDelhivery } from "@/lib/delhivery-config";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  const enabled = process.env.CHECKOUT_ORDER_CREATION_ENABLED === "true";
  if (!enabled) return handleGuestShippingRequest(request, db, false);
  const limited = await checkoutRateLimitResponse(request, db, "order");
  if (limited) return limited;
  return handleGuestShippingRequest(request, db, true, configuredDelhivery);
}
