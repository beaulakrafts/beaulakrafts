import { createHash } from "node:crypto";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { finaliseShippingQuoteInTransaction } from "./checkout-quote.ts";
import type { MeasuredParcel } from "./delhivery.ts";
import { isUuid, type StockQueryClient } from "./inventory-validation.ts";
import { validateReservationItems } from "./order-fulfilment-core.ts";
import { formatCents, toCents } from "./order-fulfilment-validation.ts";
import { OrderValidationError } from "./order-validation.ts";
import { upfrontShipping } from "./upfront-shipping.ts";

export type ShippingCarrier = {
  quote: (input: { pickupPin: string; destinationPin: string; parcel: MeasuredParcel }) =>
    Promise<{ amount: string; chargeableWeightGrams: number }>;
};

export function hashGuestToken(token: unknown): string {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) {
    throw new OrderValidationError("Order access is unavailable.", 403);
  }
  return createHash("sha256").update(token).digest("hex");
}

export async function resolveGuestOrderId(pool: CheckoutPool, token: unknown): Promise<string> {
  const hash = hashGuestToken(token);
  return checkoutTransaction(pool, async (client) => {
    const result = await client.query(
      `SELECT order_id FROM guest_order_access
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp()`,
      [hash],
    );
    if (result.rows.length !== 1 || typeof result.rows[0].order_id !== "string") {
      throw new OrderValidationError("Order access is unavailable.", 403);
    }
    return result.rows[0].order_id;
  });
}

async function snapshot(client: StockQueryClient, orderId: string) {
  const orders = await client.query(
    "SELECT status, paid_at, shipping_amount::text, total_amount::text FROM orders WHERE id = $1 FOR UPDATE", [orderId],
  );
  if (orders.rows.length !== 1) throw new OrderValidationError("The order was not found.", 404);
  const order = orders.rows[0];
  if (!["pending_shipping", "pending_payment"].includes(order.status as string) || order.paid_at != null) {
    throw new OrderValidationError("This order cannot be quoted.", 409);
  }
  const attempts = await client.query(
    `SELECT id, status, amount::text, provider_order_id, provider_payment_id, checkout_signature_verified_at, captured_at
     FROM payment_attempts WHERE order_id = $1 ORDER BY id FOR UPDATE`,
    [orderId],
  );
  const attempt = attempts.rows[0];
  if (attempts.rows.length !== 1 || !attempt ||
      attempt.status !== (order.status === "pending_shipping" ? "awaiting_shipping" : "created") ||
      attempt.provider_order_id != null || attempt.provider_payment_id != null ||
      attempt.checkout_signature_verified_at != null || attempt.captured_at != null) {
    throw new OrderValidationError("Payment requires reconciliation before quoting.", 409);
  }
  if (order.status === "pending_payment") {
    const accepted = await client.query(
      `SELECT 1 FROM order_shipping_quotes
       WHERE order_id = $1 AND accepted_at IS NOT NULL AND amount = $2::numeric LIMIT 1`,
      [orderId, order.shipping_amount],
    );
    if (typeof order.shipping_amount !== "string" || typeof order.total_amount !== "string" ||
        attempt.amount !== order.total_amount || accepted.rows.length !== 1) {
      throw new OrderValidationError("Payment requires reconciliation before quoting.", 409);
    }
  }
  const rows = await client.query(
    `SELECT p.status, p.pickup_name, p.pickup_pincode, p.reservation_id,
            r.status AS reservation_status, r.expires_at > clock_timestamp() AS active,
            a.postal_code
     FROM order_packing p
     JOIN inventory_reservations r ON r.id = p.reservation_id AND r.payment_attempt_id = $2
     JOIN order_addresses a ON a.order_id = p.order_id AND a.address_type = 'shipping'
     WHERE p.order_id = $1 FOR UPDATE OF p, r`,
    [orderId, attempt.id],
  );
  const row = rows.rows[0];
  if (!row || row.status !== "ready" || row.reservation_status !== "active" || row.active !== true) {
    throw new OrderValidationError("Complete packing with an active reservation before requesting a quote.", 409);
  }
  const pickup = await client.query(
    `SELECT 1 FROM delhivery_pickup_settings
     WHERE singleton AND is_active AND pickup_name = $1 AND pickup_pincode = $2 FOR SHARE`,
    [row.pickup_name, row.pickup_pincode],
  );
  if (pickup.rows.length !== 1) throw new OrderValidationError("The central pickup is missing or inactive.", 409);
  const parcels = await client.query(
    `SELECT id, length_cm::text, width_cm::text, height_cm::text, gross_weight_g::text
     FROM order_parcels WHERE order_id = $1 AND voided_at IS NULL ORDER BY id`,
    [orderId],
  );
  if (parcels.rows.length !== 1) {
    throw new OrderValidationError("Exactly one measured parcel is required for a shipping quote.", 409);
  }
  if (typeof row.reservation_id !== "string") throw new Error("Invalid reservation.");
  await validateReservationItems(client, orderId, row.reservation_id);
  return {
    attemptId: attempt.id as string,
    reservationId: row.reservation_id,
    pickupName: row.pickup_name as string,
    pickupPin: row.pickup_pincode as string,
    destinationPin: row.postal_code as string,
    parcelId: parcels.rows[0].id as string,
    length: parcels.rows[0].length_cm as string,
    width: parcels.rows[0].width_cm as string,
    height: parcels.rows[0].height_cm as string,
    weight: parcels.rows[0].gross_weight_g as string,
    fixedAmount: order.status === "pending_payment" ? order.shipping_amount as string : null,
  };
}

async function requestQuote(
  pool: CheckoutPool, orderId: string, requestId: string, carrier: ShippingCarrier,
  guest: boolean, token?: unknown,
) {
  if (!isUuid(orderId) || !isUuid(requestId)) throw new OrderValidationError("The quote request is invalid.");
  async function prepare(client: StockQueryClient) {
    if (guest) await authorizedOrder(client, orderId, token);
    const packing = await snapshot(client, orderId);
    const previous = await client.query(
      `SELECT order_id, amount::text, expires_at, expires_at > clock_timestamp() AS valid
       FROM order_shipping_quotes WHERE id = $1`,
      [requestId],
    );
    const latest = await client.query(
      `SELECT id, amount::text, expires_at, expires_at > clock_timestamp() AS valid
       FROM order_shipping_quotes WHERE order_id = $1 ORDER BY quoted_at DESC, id DESC LIMIT 1`,
      [orderId],
    );
    if (previous.rows.length && (previous.rows[0].order_id !== orderId ||
        previous.rows[0].valid !== true ||
        latest.rows[0]?.id !== requestId)) {
      throw new OrderValidationError("The quote request conflicts or has expired.", 409);
    }
    if (latest.rows[0]?.valid === true) {
      return { packing, current: { id: latest.rows[0].id as string, amount: latest.rows[0].amount as string,
        expiresAt: latest.rows[0].expires_at, replayed: true } };
    }
    if (guest && !latest.rows.length) {
      throw new OrderValidationError("Your order is still awaiting its first shipping quote.", 409);
    }
    return { packing, current: null };
  }
  const initial = await checkoutTransaction(pool, prepare);
  if (initial.current) return initial.current;
  const before = initial.packing;
  const rate = await carrier.quote({
    pickupPin: before.pickupPin,
    destinationPin: before.destinationPin,
    parcel: {
      lengthCm: Number(before.length), widthCm: Number(before.width),
      heightCm: Number(before.height), grossWeightGrams: Number(before.weight),
    },
  });
  if (!/^\d{1,10}\.\d{2}$/.test(rate.amount) || toCents(rate.amount) <= 0 ||
      !Number.isSafeInteger(rate.chargeableWeightGrams) || rate.chargeableWeightGrams <= 0) {
    throw new OrderValidationError("The shipping provider returned an invalid quote.", 503);
  }
  return checkoutTransaction(pool, async (client) => {
    const prepared = await prepare(client);
    if (prepared.current) return prepared.current;
    const after = prepared.packing;
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      throw new OrderValidationError("Packing changed while the quote was requested.", 409);
    }
    if (before.fixedAmount !== null && toCents(before.fixedAmount) !== toCents(rate.amount)) {
      throw new OrderValidationError("The shipping rate changed. This order requires review before payment.", 409);
    }
    const result = await client.query(
      `INSERT INTO order_shipping_quotes (id, order_id, parcel_id, amount, response, expires_at)
       SELECT $1, $2, $3, $4, $5::jsonb, LEAST(r.expires_at, clock_timestamp() + interval '15 minutes')
       FROM inventory_reservations r
       WHERE r.id = $6 AND r.status = 'active' AND r.expires_at > clock_timestamp()
       RETURNING amount::text, expires_at`,
      [requestId, orderId, before.parcelId, rate.amount, JSON.stringify(rate), before.reservationId],
    );
    if (result.rows.length !== 1) throw new OrderValidationError("The reservation expired during quoting.", 409);
    return { id: requestId, amount: result.rows[0].amount, expiresAt: result.rows[0].expires_at, replayed: false };
  });
}

export function requestShippingQuote(pool: CheckoutPool, orderId: string, requestId: string, carrier: ShippingCarrier) {
  return requestQuote(pool, orderId, requestId, carrier, false);
}

export function refreshGuestShippingQuote(
  pool: CheckoutPool, orderId: string, token: unknown, requestId: string, carrier: ShippingCarrier,
) {
  return requestQuote(pool, orderId, requestId, carrier, true, token);
}

async function authorizedOrder(client: StockQueryClient, orderId: string, token: unknown) {
  const hash = hashGuestToken(token);
  if (!isUuid(orderId)) throw new OrderValidationError("Order access is unavailable.", 403);
  const result = await client.query(
    `SELECT o.status, o.order_number, o.items_subtotal::text, o.total_amount::text
     FROM orders o JOIN guest_order_access a ON a.order_id = o.id
     WHERE o.id = $1 AND a.token_hash = $2 AND a.revoked_at IS NULL
       AND a.expires_at > clock_timestamp() AND o.paid_at IS NULL
       AND o.status IN ('pending_shipping', 'pending_payment') FOR UPDATE OF o`,
    [orderId, hash],
  );
  if (result.rows.length !== 1) throw new OrderValidationError("Order access is unavailable.", 403);
  return result.rows[0];
}

export async function readGuestShippingQuote(pool: CheckoutPool, orderId: string, token: unknown) {
  return checkoutTransaction(pool, async (client) => {
    const order = await authorizedOrder(client, orderId, token);
    if (typeof order.items_subtotal !== "string") throw new Error("Invalid order subtotal.");
    const itemRows = await client.query(
      `SELECT product_name_snapshot, quantity, unit_price_snapshot::text, line_total_snapshot::text
       FROM order_items WHERE order_id = $1 ORDER BY id`,
      [orderId],
    );
    const items = itemRows.rows.map((item) => {
      if (typeof item.product_name_snapshot !== "string" ||
          typeof item.quantity !== "number" || !Number.isSafeInteger(item.quantity) || item.quantity < 1 ||
          typeof item.unit_price_snapshot !== "string" || !/^\d+\.\d{2}$/.test(item.unit_price_snapshot) ||
          typeof item.line_total_snapshot !== "string" || !/^\d+\.\d{2}$/.test(item.line_total_snapshot)) {
        throw new Error("Invalid order item snapshot.");
      }
      return { name: item.product_name_snapshot, quantity: item.quantity,
        unitPrice: item.unit_price_snapshot, lineTotal: item.line_total_snapshot };
    });
    const upfront = await upfrontShipping(client, orderId);
    if (upfront) {
      const reservation = await client.query(
        `SELECT expires_at FROM inventory_reservations
         WHERE order_id = $1 AND status = 'active' AND expires_at > clock_timestamp()`, [orderId],
      );
      const payable = order.status === "pending_payment" && reservation.rows.length === 1;
      return { orderNumber: order.order_number, status: order.status, subtotal: order.items_subtotal, items,
        quote: payable ? { id: orderId, amount: upfront.amount, total: order.total_amount,
          expiresAt: reservation.rows[0].expires_at, accepted: true } : null };
    }
    const quotes = await client.query(
      `SELECT q.id, q.amount::text,
              q.expires_at,
              q.accepted_at,
              q.expires_at > clock_timestamp() AND r.status = 'active'
                AND r.expires_at > clock_timestamp() AND p.status = 'ready'
                AND EXISTS (
                  SELECT 1 FROM order_parcels parcel
                  WHERE parcel.id = q.parcel_id AND parcel.order_id = q.order_id AND parcel.voided_at IS NULL
                )
                AND (SELECT count(*) FROM order_parcels parcel
                     WHERE parcel.order_id = q.order_id AND parcel.voided_at IS NULL) = 1
                AND EXISTS (
                  SELECT 1 FROM delhivery_pickup_settings s
                  WHERE s.singleton AND s.is_active AND s.pickup_name = p.pickup_name
                    AND s.pickup_pincode = p.pickup_pincode
                ) AS valid
       FROM order_shipping_quotes q
       JOIN orders o ON o.id = q.order_id
       JOIN order_packing p ON p.order_id = q.order_id
       JOIN inventory_reservations r ON r.id = p.reservation_id
       WHERE q.order_id = $1 ORDER BY q.quoted_at DESC, q.id DESC LIMIT 1`,
      [orderId],
    );
    const quote = quotes.rows[0];
    if (!quote || quote.valid !== true || typeof quote.amount !== "string") {
      return { orderNumber: order.order_number, status: order.status, subtotal: order.items_subtotal, items, quote: null };
    }
    const totalCents = toCents(order.items_subtotal) + toCents(quote.amount);
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0 || totalCents > 999_999_999_999) {
      throw new OrderValidationError("The quoted order total cannot be paid.", 409);
    }
    const total = formatCents(totalCents);
    return { orderNumber: order.order_number, status: order.status, subtotal: order.items_subtotal, items, quote: {
      id: quote.id, amount: quote.amount, total, expiresAt: quote.expires_at, accepted: quote.accepted_at != null,
    } };
  });
}

export async function acceptGuestShippingQuote(pool: CheckoutPool, orderId: string, token: unknown, quoteId: string) {
  if (!isUuid(quoteId)) throw new OrderValidationError("The quote is invalid.", 400);
  return checkoutTransaction(pool, async (client) => {
    await authorizedOrder(client, orderId, token);
    const packing = await snapshot(client, orderId);
    const quotes = await client.query(
      `SELECT q.id, q.parcel_id, q.amount::text, q.accepted_at, q.expires_at > clock_timestamp() AS valid,
              r.payment_attempt_id
       FROM order_shipping_quotes q
       JOIN order_packing p ON p.order_id = q.order_id
       JOIN inventory_reservations r ON r.id = p.reservation_id
       WHERE q.order_id = $1 ORDER BY q.quoted_at DESC, q.id DESC LIMIT 1 FOR UPDATE OF q`,
      [orderId],
    );
    const quote = quotes.rows[0];
    if (!quote || quote.id !== quoteId || quote.valid !== true ||
        quote.parcel_id !== packing.parcelId ||
        typeof quote.amount !== "string" || typeof quote.payment_attempt_id !== "string") {
      throw new OrderValidationError("This shipping quote has expired or changed. Request a fresh quote.", 409);
    }
    const result = await finaliseShippingQuoteInTransaction(client, orderId, quote.payment_attempt_id, quote.amount);
    if (quote.accepted_at == null) {
      const updated = await client.query(
        `UPDATE order_shipping_quotes SET accepted_at = clock_timestamp()
         WHERE id = $1 AND accepted_at IS NULL AND expires_at > clock_timestamp() RETURNING id`,
        [quoteId],
      );
      if (updated.rows.length !== 1) throw new OrderValidationError("The shipping quote has expired.", 409);
    }
    await client.query("SELECT public.begin_payment_reservation_window($1, $2)", [orderId, hashGuestToken(token)]);
    return result;
  });
}
