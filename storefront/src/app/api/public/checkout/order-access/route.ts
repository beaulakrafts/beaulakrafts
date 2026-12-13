import { db } from "@/lib/db";
import { isSameOrigin, originRejected } from "@/lib/admin-api";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { handleGuestShippingRequest } from "@/lib/guest-shipping-request";
import { DelhiveryClient, DelhiveryError } from "@/lib/delhivery";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  const enabled = process.env.CHECKOUT_ORDER_CREATION_ENABLED === "true";
  if (!enabled) return handleGuestShippingRequest(request, db, false);
  const limited = await checkoutRateLimitResponse(request, db, "order");
  if (limited) return limited;
  return handleGuestShippingRequest(request, db, true, () => {
    const environment = process.env.DELHIVERY_ENVIRONMENT;
    const token = process.env.DELHIVERY_API_TOKEN;
    if ((environment !== "staging" && environment !== "production") || !token) {
      throw new DelhiveryError("configuration");
    }
    return new DelhiveryClient({ token, environment });
  });
}
