import type { PublicProduct } from "./public-catalog.ts";
import {
  checkoutProductIds,
  checkoutLineTotal,
  checkoutUnitPricing,
  validateCheckoutCart,
  validateCheckoutDetails,
} from "./checkout-validation.ts";

const MAX_CHECKOUT_BODY_BYTES = 256 * 1024;

export async function readCheckoutBody(request: Request): Promise<
  { body: Record<string, unknown>; error?: never } | { error: Response; body?: never }
> {
  let body: unknown;
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_CHECKOUT_BODY_BYTES)) {
    return { error: Response.json({ error: "Checkout request is too large or has an invalid length." }, { status: 413 }) };
  }
  try {
    if (!request.body) throw new Error("Missing request body.");
    const reader = request.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_CHECKOUT_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        return { error: Response.json({ error: "Checkout request is too large." }, { status: 413 }) };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    body = JSON.parse(text);
  } catch {
    return { error: Response.json({ error: "Invalid checkout request." }, { status: 400 }) };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: Response.json({ error: "Invalid checkout request." }, { status: 400 }) };
  }
  return { body: body as Record<string, unknown> };
}

export async function validateCheckoutRequest(
  request: Request,
  getProducts: (ids: string[]) => Promise<PublicProduct[]>,
) {
  const parsed = await readCheckoutBody(request);
  if (parsed.error) return parsed.error;
  const input = parsed.body;
  const detailsErrors = validateCheckoutDetails(input.details);
  const ids = checkoutProductIds(input.items);
  if (!ids) {
    return Response.json({
      detailsErrors,
      cartErrors: ["Your cart is empty or contains invalid or duplicate items. Return to the cart to update it."],
    }, { status: 400 });
  }
  try {
    const products = await getProducts(ids);
    const cart = validateCheckoutCart(input.items, products);
    const status = cart.errors.length ? 409 : Object.keys(detailsErrors).length ? 400 : 200;
    const byId = new Map(products.map((product) => [product.id.toLowerCase(), product]));
    const items = cart.errors.length || !Array.isArray(input.items) ? [] : input.items.map((item: unknown) => {
      if (!item || typeof item !== "object" || !("productId" in item) || !("quantity" in item) ||
          typeof item.productId !== "string" || typeof item.quantity !== "number") {
        throw new Error("Invalid validated checkout item.");
      }
      const product = byId.get(item.productId.toLowerCase());
      if (!product) throw new Error("Validated checkout product is missing.");
      const { unitPrice } = checkoutUnitPricing(product, item.quantity);
      return {
        productId: product.id,
        name: product.name,
        quantity: item.quantity,
        unitPrice,
        lineTotal: checkoutLineTotal(unitPrice, item.quantity),
      };
    });
    return Response.json({
      detailsErrors,
      cartErrors: cart.errors,
      products,
      subtotal: cart.subtotal,
      items,
      shipping: null,
      total: null,
    }, { status, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error &&
      typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : "unknown";
    console.error("Checkout validation failed.", { code });
    return Response.json({ error: "Checkout could not be checked. Please try again." }, { status: 503 });
  }
}
