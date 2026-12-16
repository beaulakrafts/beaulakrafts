import { readCheckoutBody } from "./checkout-request.ts";
import type { CheckoutPool } from "./checkout-transaction.ts";
import { OrderValidationError } from "./order-validation.ts";
import { readPaymentConfirmation } from "./payment-confirmation.ts";

export async function handlePaymentConfirmation(request: Request, pool: CheckoutPool, enabled: boolean) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  if (!enabled) return Response.json({ error: "Order access is unavailable." }, { status: 503, headers });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return Response.json({ error: "Send the request as JSON." }, { status: 415, headers });
  }
  const parsed = await readCheckoutBody(request);
  if (parsed.error) return parsed.error;
  const token = (request.headers.get("authorization") ?? "").match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  try {
    return Response.json(await readPaymentConfirmation(pool, token), { headers });
  } catch (error) {
    if (error instanceof OrderValidationError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    console.error("Payment confirmation access failed.");
    return Response.json({ error: "Order access is temporarily unavailable." }, { status: 503, headers });
  }
}
