import { OrderValidationError } from "./order-validation.ts";
import { readCheckoutBody } from "./checkout-request.ts";
import { acceptGuestShippingQuote, readGuestShippingQuote, refreshGuestShippingQuote, resolveGuestOrderId, type ShippingCarrier } from "./shipping-workflow.ts";
import { DelhiveryError } from "./delhivery.ts";
import type { CheckoutPool } from "./checkout-transaction.ts";

export async function handleGuestShippingRequest(
  request: Request, pool: CheckoutPool, enabled: boolean, getCarrier?: () => ShippingCarrier,
) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  if (!enabled) return Response.json({ error: "Order access is not available yet." }, { status: 503, headers });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return Response.json({ error: "Send the request as JSON." }, { status: 415, headers });
  }
  const parsed = await readCheckoutBody(request);
  if (parsed.error) return parsed.error;
  const token = (request.headers.get("authorization") ?? "").match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  const { action, quoteId, requestId } = parsed.body;
  if (!["view", "accept", "refresh"].includes(action as string) ||
      (action === "accept" && typeof quoteId !== "string") ||
      (action === "refresh" && typeof requestId !== "string")) {
    return Response.json({ error: "The order request is invalid." }, { status: 400, headers });
  }
  try {
    const orderId = await resolveGuestOrderId(pool, token);
    let result;
    if (action === "view") result = await readGuestShippingQuote(pool, orderId, token);
    else if (action === "accept") result = await acceptGuestShippingQuote(pool, orderId, token, quoteId as string);
    else {
      if (!getCarrier) throw new DelhiveryError("configuration");
      result = await refreshGuestShippingQuote(pool, orderId, token, requestId as string, getCarrier());
    }
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof OrderValidationError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    if (error instanceof DelhiveryError) {
      return Response.json({ error: error.message }, { status: error.kind === "unavailable" ? 409 : 503, headers });
    }
    console.error("Guest shipping access failed.");
    return Response.json({ error: "Order access is temporarily unavailable." }, { status: 503, headers });
  }
}
