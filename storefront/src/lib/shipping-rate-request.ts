import { readCheckoutBody } from "./checkout-request.ts";
import type { CheckoutPool } from "./checkout-transaction.ts";
import { checkoutProductIds } from "./checkout-validation.ts";
import { DelhiveryError } from "./delhivery.ts";
import { OrderValidationError } from "./order-validation.ts";
import { quoteUpfrontShipping, type RateCarrier } from "./upfront-shipping.ts";

export async function handleShippingRateRequest(
  request: Request, pool: CheckoutPool, enabled: boolean, getCarrier: () => RateCarrier,
) {
  const headers = { "Cache-Control": "no-store" };
  if (!enabled) return Response.json({ error: "Checkout is not available yet." }, { status: 503, headers });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return Response.json({ error: "Send the request as JSON." }, { status: 415, headers });
  }
  const parsed = await readCheckoutBody(request);
  if (parsed.error) return parsed.error;
  const { items, pin } = parsed.body;
  if (typeof pin !== "string" || !/^[1-9]\d{5}$/.test(pin) || !checkoutProductIds(items)) {
    return Response.json({ error: "Enter a valid six-digit PIN code." }, { status: 400, headers });
  }
  try {
    const quote = await quoteUpfrontShipping(
      pool, items as { productId: string; quantity: number }[], pin, getCarrier(),
    );
    return Response.json({ amount: quote.amount }, { headers });
  } catch (error) {
    if (error instanceof OrderValidationError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    if (error instanceof DelhiveryError) {
      return Response.json({ error: error.message }, { status: error.kind === "unavailable" ? 409 : 503, headers });
    }
    console.error("Shipping rate lookup failed.");
    return Response.json({ error: "Shipping could not be calculated. Please try again." }, { status: 503, headers });
  }
}
