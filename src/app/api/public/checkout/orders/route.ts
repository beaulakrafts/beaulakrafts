import { after } from "next/server";
import { db } from "@/lib/db";
import { handleGuestOrderRequest } from "@/lib/guest-order-request";
import { checkoutRateLimitResponse, currentVisitor } from "@/lib/checkout-rate-limit-response";
import { warnOwner } from "@/lib/owner-warning";
import { releaseExpiredStock } from "@/lib/stock-release";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const enabled = process.env.CHECKOUT_ORDER_CREATION_ENABLED === "true";
  if (!enabled) return handleGuestOrderRequest(request, db, false);
  const limited = await checkoutRateLimitResponse(request, db, "order");
  if (limited) return limited;
  await releaseExpiredStock();
  const response = await handleGuestOrderRequest(request, db, true, currentVisitor());
  if (response.status === 403 && (await response.clone().json()).code === "unpaid_limit") after(() => warnOwner("unpaidOrders"));
  return response;
}
