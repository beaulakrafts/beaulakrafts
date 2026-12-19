import { db } from "@/lib/db";
import { handleGuestOrderRequest } from "@/lib/guest-order-request";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { releaseExpiredStock } from "@/lib/stock-release";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const enabled = process.env.CHECKOUT_ORDER_CREATION_ENABLED === "true";
  if (!enabled) return handleGuestOrderRequest(request, db, false);
  const limited = await checkoutRateLimitResponse(request, db, "order");
  if (limited) return limited;
  await releaseExpiredStock();
  return handleGuestOrderRequest(request, db, true);
}
