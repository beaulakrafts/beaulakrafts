import { getContext } from "@netlify/functions";
import type { CheckoutPool } from "./checkout-transaction.ts";
import { checkCheckoutRateLimit, visitorHash, type RateLimitKind } from "./checkout-rate-limit.ts";
import { warnOwner } from "./owner-warning.ts";

// getContext() only works inside Netlify's runtime. Under `next dev` there is no
// request context, so use a fixed local address there and nowhere else.
function clientIp() {
  try {
    return getContext().ip;
  } catch (error) {
    if (process.env.NODE_ENV === "development") return "127.0.0.1";
    throw error;
  }
}

export function currentVisitor() {
  return visitorHash(clientIp(), process.env.CHECKOUT_RATE_LIMIT_SECRET ?? "");
}

export async function checkoutRateLimitResponse(request: Request, pool: CheckoutPool, kind: RateLimitKind) {
  try {
    const result = await checkCheckoutRateLimit(pool, {
      ip: clientIp(),
      secret: process.env.CHECKOUT_RATE_LIMIT_SECRET ?? "",
      kind,
      idempotencyKey: request.headers.get("idempotency-key") ?? undefined,
    });
    if (!result.allowed) {
      return Response.json({
        error: result.retryAfter > 60
          ? "Too many requests. Please try again later."
          : "Too many requests. Please try again in a minute.",
      }, {
        status: 429, headers: { "Retry-After": String(result.retryAfter), "Cache-Control": "no-store" },
      });
    }
    return null;
  } catch {
    // A fault in the limiter must not stop people browsing or filling a cart.
    if (kind === "browse") return null;
    console.error("Checkout rate limiting is unavailable.");
    await warnOwner("limits");
    return Response.json({ error: "Checkout is temporarily unavailable. Please try again." }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }
}
