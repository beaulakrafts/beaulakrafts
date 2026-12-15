import { db } from "@/lib/db";
import { handleGuestOrderRequest } from "@/lib/guest-order-request";
import { configuredDelhivery } from "@/lib/delhivery-config";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const enabled = process.env.CHECKOUT_ORDER_CREATION_ENABLED === "true";
  if (!enabled) return handleGuestOrderRequest(request, db, false);
  const limited = await checkoutRateLimitResponse(request, db, "order");
  if (limited) return limited;
  return handleGuestOrderRequest(request, db, true, configuredDelhivery);
}
