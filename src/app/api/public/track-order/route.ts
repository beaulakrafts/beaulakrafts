import { isSameOrigin, originRejected } from "@/lib/admin-api";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { db } from "@/lib/db";
import { handleTrackOrder } from "@/lib/track-order";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  const limited = await checkoutRateLimitResponse(request, db, "track");
  if (limited) return limited;
  return handleTrackOrder(request, db);
}
