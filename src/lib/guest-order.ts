import { createHash } from "node:crypto";
import { getCheckoutCatalog, lockCheckoutCatalog } from "./checkout-catalog.ts";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { checkoutLineTotal, checkoutProductIds, checkoutUnitPricing, customisationLabels, validateCheckoutCart, validateCheckoutDetails } from "./checkout-validation.ts";
import { reserveOrderStock } from "./order-fulfilment-core.ts";
import { OrderValidationError } from "./order-validation.ts";
import type { CartCustomisation } from "./cart.ts";
import type { PublicProduct } from "./public-catalog.ts";
import { hashGuestToken } from "./guest-access.ts";
import { finaliseShippingQuoteInTransaction } from "./checkout-quote.ts";
import { currentDeliveryFee } from "./upfront-shipping.ts";
import { assertShopOpen } from "./shop-closure.ts";
import { createOrderNumber } from "./order-number.ts";
import { limitUnpaidOrders, recordUnpaidOrder } from "./unpaid-orders.ts";
import { readPrivacyPolicy } from "./privacy-policy.ts";

type GuestItem = { productId: string; quantity: number; customisation: CartCustomisation };
export class GuestOrderKeyConflictError extends OrderValidationError {}
type GuestDetails = {
  name: string; mobile: string; email: string; billingSame: boolean;
  delivery: { line1: string; line2: string; city: string; state: string; pin: string };
  billing: { line1: string; line2: string; city: string; state: string; pin: string };
};

function parseInput(body: Record<string, unknown>) {
  const errors = validateCheckoutDetails(body.details);
  if (Object.keys(errors).length) throw new OrderValidationError("Check your contact and address details.", 400);
  if (!checkoutProductIds(body.items) || !Array.isArray(body.items)) {
    throw new OrderValidationError("Your cart is empty or invalid.", 400);
  }
  const rawDetails = body.details as Record<string, string | boolean>;
  const text = (key: string) => typeof rawDetails[key] === "string" ? (rawDetails[key] as string).trim() : "";
  const address = (prefix: string) => ({
    line1: text(`${prefix}Line1`), line2: text(`${prefix}Line2`),
    city: text(`${prefix}City`), state: text(`${prefix}State`), pin: text(`${prefix}Pin`),
  });
  const mobile = text("mobile").replace(/[\s-]/g, "").replace(/^(?:\+91|0)/, "");
  const delivery = address("delivery");
  const details: GuestDetails = {
    name: text("name"), mobile: `+91${mobile}`, email: text("email"),
    billingSame: rawDetails.billingSame === true, delivery,
    billing: rawDetails.billingSame === true ? delivery : address("billing"),
  };
  const items: GuestItem[] = body.items.map((raw: Record<string, unknown>) => {
    const customisation: CartCustomisation = {};
    if (raw.customisation !== undefined) {
      if (!raw.customisation || typeof raw.customisation !== "object" || Array.isArray(raw.customisation)) {
        throw new OrderValidationError("Your cart contains invalid customisations.", 400);
      }
      for (const [key, value] of Object.entries(raw.customisation)) {
        if (!Object.prototype.hasOwnProperty.call(customisationLabels, key) ||
            typeof value !== "string" || value.length > 200 || value.includes("\0")) {
          throw new OrderValidationError("Your cart contains invalid customisations.", 400);
        }
        if (value.trim()) customisation[key as keyof CartCustomisation] = value.trim();
      }
    }
    const ordered = Object.fromEntries(Object.entries(customisation).sort(([a], [b]) => a.localeCompare(b)));
    return { productId: (raw.productId as string).toLowerCase(), quantity: raw.quantity as number, customisation: ordered };
  });
  items.sort((a, b) => a.productId.localeCompare(b.productId));
  return { details, items };
}

// The flat delivery charge is added here, so the order is ready to pay at once.
export async function createGuestOrder(
  pool: CheckoutPool, body: Record<string, unknown>, idempotencyKey: string, visitor: string | null = null,
) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    throw new OrderValidationError("A valid idempotency key is required.", 400);
  }
  const { details, items } = parseInput(body);
  const policyVersion = body.policyVersion;
  if (typeof policyVersion !== "number" || !Number.isSafeInteger(policyVersion) || policyVersion < 1) {
    throw new OrderValidationError("Please refresh this page and try again.", 400);
  }
  const tokenHash = hashGuestToken(body.accessToken);
  const ttl = process.env.GUEST_ORDER_ACCESS_TTL_HOURS ?? "24";
  if (!/^\d+$/.test(ttl) || Number(ttl) < 1 || Number(ttl) > 720) {
    throw new Error("Guest order access expiry is not configured correctly.");
  }
  const hash = createHash("sha256").update(JSON.stringify({ details, items })).digest("hex");
  const key = `guest-checkout:${idempotencyKey.toLowerCase()}`;
  return checkoutTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
    const previous = await client.query(
      `SELECT o.id, o.order_number, o.status, p.status AS payment_status,
              i.product_snapshot->>'checkoutRequestHash' AS request_hash
       FROM payment_attempts p JOIN orders o ON o.id = p.order_id
       JOIN order_items i ON i.order_id = o.id
       WHERE p.idempotency_key = $1 ORDER BY i.id LIMIT 1`,
      [key],
    );
    if (previous.rows.length) {
      const prior = previous.rows[0];
      if (prior.request_hash !== hash) {
        throw new GuestOrderKeyConflictError("This idempotency key was used for a different checkout.", 409);
      }
      const access = await client.query(
        `INSERT INTO guest_order_access (order_id, token_hash, expires_at)
         VALUES ($1, $2, clock_timestamp() + $3 * interval '1 hour')
         ON CONFLICT (order_id) DO NOTHING RETURNING token_hash`,
        [prior.id, tokenHash, Number(ttl)],
      );
      if (!access.rows.length) {
        const saved = await client.query("SELECT token_hash FROM guest_order_access WHERE order_id = $1", [prior.id]);
        if (saved.rows.length !== 1 || saved.rows[0].token_hash !== tokenHash) {
          throw new GuestOrderKeyConflictError("This idempotency key was used for a different checkout.", 409);
        }
      }
      return { id: prior.id, orderNumber: prior.order_number, status: prior.status, paymentStatus: prior.payment_status, replayed: true };
    }
    await assertShopOpen(client);
    if (visitor) await limitUnpaidOrders(client, visitor);
    // A policy updated during checkout doesn't stop the order: it records the version the customer saw.
    if (policyVersion > (await readPrivacyPolicy(client)).version) {
      throw new OrderValidationError("The policy version is not valid. Refresh this page and try again.", 400);
    }
    const ids = items.map((item) => item.productId);
    await lockCheckoutCatalog(client, ids);
    const deliveryFee = await currentDeliveryFee(client);
    if (body.expectedShipping !== deliveryFee) {
      throw new OrderValidationError("The delivery charge has changed. Refresh this page to see the new total.", 409);
    }
    const products = await getCheckoutCatalog(client, ids);
    const validationProducts: PublicProduct[] = products.map((product) => ({ ...product, images: [] }));
    const cart = validateCheckoutCart(items, validationProducts);
    if (cart.errors.length || cart.subtotal === null) {
      throw new OrderValidationError(cart.errors.join(" ") || "Your cart could not be validated.", 409);
    }
    {
      if (!body.expectedPrices || typeof body.expectedPrices !== "object" || Array.isArray(body.expectedPrices)) {
        throw new OrderValidationError("Current prices could not be verified.", 400);
      }
      const entries = Object.entries(body.expectedPrices);
      const expected = new Map(entries.map(([id, price]) => [id.toLowerCase(), price]));
      if (entries.length !== items.length || expected.size !== items.length ||
          items.some((item) => {
            const price = expected.get(item.productId);
            return typeof price !== "string" || !/^\d+\.\d{2}$/.test(price);
          })) {
        throw new OrderValidationError("Current prices could not be verified.", 400);
      }
      if (items.some((item) => {
        const product = products.find((entry) => entry.id.toLowerCase() === item.productId);
        return !product || expected.get(item.productId) !== checkoutUnitPricing(product, item.quantity).unitPrice;
      })) {
        throw new OrderValidationError("Prices have changed. Review your cart before placing the order.", 409);
      }
    }
    if (BigInt(cart.subtotal.replace(".", "")) > BigInt("999999999999")) {
      throw new OrderValidationError("The order subtotal is too large.", 400);
    }
    // A short number can repeat by chance, so a taken one is replaced.
    let orderNumber = "";
    let orderId: string | undefined;
    for (let attempt = 0; attempt < 5 && !orderId; attempt += 1) {
      orderNumber = createOrderNumber();
      const orders = await client.query(
        `INSERT INTO orders (order_number, status, contact_name, contact_email, contact_phone_e164,
                             items_subtotal, shipping_amount, total_amount,
                             policy_version, policy_accepted_at)
         VALUES ($1, 'pending_shipping', $2, $3, $4, $5, NULL, NULL, $6, clock_timestamp())
         ON CONFLICT (order_number) DO NOTHING RETURNING id`,
        [orderNumber, details.name, details.email, details.mobile, cart.subtotal, policyVersion],
      );
      orderId = orders.rows[0]?.id as string | undefined;
    }
    if (!orderId) throw new Error("An order number could not be created.");
    if (visitor) await recordUnpaidOrder(client, visitor, orderId);
    await client.query(
      `INSERT INTO guest_order_access (order_id, token_hash, expires_at)
       VALUES ($1, $2, clock_timestamp() + $3 * interval '1 hour')`,
      [orderId, tokenHash, Number(ttl)],
    );
    for (const [addressType, address] of [["shipping", details.delivery], ["billing", details.billing]] as const) {
      await client.query(
        `INSERT INTO order_addresses (order_id, address_type, recipient_name, phone_e164, email, address_line_1,
                                      address_line_2, city, state_or_union_territory, postal_code)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [orderId, addressType, details.name, details.mobile, details.email, address.line1,
          address.line2 || null, address.city, address.state, address.pin],
      );
    }
    const byId = new Map(products.map((product) => [product.id.toLowerCase(), product]));
    for (const item of items) {
      const product = byId.get(item.productId);
      if (!product) throw new OrderValidationError("A product is no longer available.", 409);
      const { unitPrice, tier } = checkoutUnitPricing(product, item.quantity);
      const lineTotal = checkoutLineTotal(unitPrice, item.quantity);
      // The name carries the colours, so the order, emails and tracking page all show them.
      const nameWithColours = product.colours.length
        ? `${product.name} (${item.customisation.colour})`
        : product.name;
      const snapshot = {
        name: product.name, sku: product.sku, unit: product.unit, price: unitPrice,
        category: product.category, checkoutRequestHash: hash,
      };
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name_snapshot, sku_snapshot, unit_snapshot,
                                  quantity, pricing_source, unit_price_snapshot, line_total_snapshot,
                                  product_snapshot, customisation_snapshot, bulk_pricing_tier_id, bulk_tier_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13::jsonb)`,
        [orderId, item.productId, nameWithColours, product.sku, product.unit, item.quantity,
          tier ? "bulk_tier" : "product_price", unitPrice, lineTotal, JSON.stringify(snapshot),
          JSON.stringify(item.customisation), tier?.id ?? null, tier ? JSON.stringify(tier) : null],
      );
    }
    const attempts = await client.query(
      `INSERT INTO payment_attempts (order_id, idempotency_key, status, amount)
       VALUES ($1, $2, 'awaiting_shipping', NULL) RETURNING id`,
      [orderId, key],
    );
    await reserveOrderStock(client, orderId, { paymentAttemptId: attempts.rows[0].id as string });
    await client.query(
      `INSERT INTO order_status_history (order_id, previous_status, new_status, transition_source, reason)
       VALUES ($1, NULL, 'pending_shipping', 'checkout', 'Guest checkout created.')`,
      [orderId],
    );
    await client.query(
      "INSERT INTO order_upfront_shipping (order_id, amount) VALUES ($1, $2::numeric)", [orderId, deliveryFee],
    );
    await finaliseShippingQuoteInTransaction(client, orderId, attempts.rows[0].id as string, deliveryFee);
    return { id: orderId, orderNumber, status: "pending_payment", paymentStatus: "created", replayed: false };
  });
}
