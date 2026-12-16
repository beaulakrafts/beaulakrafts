import { getPublicCartProducts } from "@/lib/public-catalog";
import { validateCheckoutRequest } from "@/lib/checkout-request";
import { db } from "@/lib/db";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const limited = await checkoutRateLimitResponse(request, db, "validate");
  if (limited) return limited;
  return validateCheckoutRequest(request, getPublicCartProducts);
}
