import { readCheckoutBody } from "./checkout-request.ts";
import { createGuestOrder, GuestOrderKeyConflictError } from "./guest-order.ts";
import type { CheckoutPool } from "./checkout-transaction.ts";
import { OrderValidationError } from "./order-validation.ts";
import { UnpaidOrderLimitError } from "./unpaid-orders.ts";

export async function handleGuestOrderRequest(
  request: Request, pool: CheckoutPool, enabled: boolean, visitor: string | null = null,
) {
  const headers = { "Cache-Control": "no-store" };
  if (!enabled) return Response.json({ error: "Order creation is not available yet.", code: "checkout_disabled" }, { status: 503, headers });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return Response.json({ error: "Send checkout as JSON." }, { status: 415, headers });
  }
  const parsed = await readCheckoutBody(request);
  if (parsed.error) return parsed.error;
  try {
    const order = await createGuestOrder(pool, parsed.body, request.headers.get("idempotency-key") ?? "", visitor);
    return Response.json({ orderNumber: order.orderNumber, status: order.status,
      paymentStatus: order.paymentStatus, replayed: order.replayed },
    { status: order.replayed ? 200 : 201, headers });
  } catch (error) {
    if (error instanceof GuestOrderKeyConflictError) {
      return Response.json({ error: error.message, code: "idempotency_conflict" }, { status: 409, headers });
    }
    if (error instanceof UnpaidOrderLimitError) {
      return Response.json({ error: error.message, code: "unpaid_limit" }, { status: 403, headers });
    }
    if (error instanceof OrderValidationError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    const code = error && typeof error === "object" && "code" in error &&
      typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : "unknown";
    console.error("Guest order creation failed.", { code });
    return Response.json({ error: "Your order could not be created. Please try again." }, { status: 503, headers });
  }
}
