import { OrderValidationError } from "./order-validation.ts";
import { readCheckoutBody } from "./checkout-request.ts";
import { readGuestOrder, resolveGuestOrderId } from "./guest-access.ts";
import type { CheckoutPool } from "./checkout-transaction.ts";

export async function handleGuestShippingRequest(
  request: Request, pool: CheckoutPool, enabled: boolean,
) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  if (!enabled) return Response.json({ error: "Order access is not available yet." }, { status: 503, headers });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return Response.json({ error: "Send the request as JSON." }, { status: 415, headers });
  }
  const parsed = await readCheckoutBody(request);
  if (parsed.error) return parsed.error;
  const token = (request.headers.get("authorization") ?? "").match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  if (parsed.body.action !== "view") {
    return Response.json({ error: "The order request is invalid." }, { status: 400, headers });
  }
  try {
    const orderId = await resolveGuestOrderId(pool, token);
    const result = await readGuestOrder(pool, orderId, token);
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof OrderValidationError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    console.error("Guest order access failed.");
    return Response.json({ error: "Order access is temporarily unavailable." }, { status: 503, headers });
  }
}
