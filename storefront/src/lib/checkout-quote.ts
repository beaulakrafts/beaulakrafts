import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { OrderValidationError } from "./order-validation.ts";
import { validateReservationItems } from "./order-fulfilment-core.ts";
import { formatCents, toCents } from "./order-fulfilment-validation.ts";
import type { StockQueryClient } from "./inventory-validation.ts";

// Only a future trusted shipping integration may call this with a verified
// quote; this function does not authenticate a quote or contact a carrier.
export async function finaliseShippingQuote(
  pool: CheckoutPool,
  orderId: string,
  paymentAttemptId: string,
  shippingAmount: string,
) {
  return checkoutTransaction(pool, (client) =>
    finaliseShippingQuoteInTransaction(client, orderId, paymentAttemptId, shippingAmount));
}

export async function finaliseShippingQuoteInTransaction(
  client: StockQueryClient,
  orderId: string,
  paymentAttemptId: string,
  shippingAmount: string,
) {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(shippingAmount)) {
    throw new OrderValidationError("The shipping quote is invalid.");
  }
  const shippingCents = toCents(shippingAmount);
    const orders = (await client.query(
      `SELECT status, items_subtotal::text, shipping_amount::text, total_amount::text
       FROM orders WHERE id = $1 FOR UPDATE`,
      [orderId],
    )).rows;
    if (orders.length !== 1) throw new OrderValidationError("The order was not found.", 404);
    const order = orders[0];
    const attempts = (await client.query(
      `SELECT id, status, amount::text, provider_order_id, provider_payment_id,
              checkout_signature_verified_at, captured_at
       FROM payment_attempts WHERE order_id = $1 ORDER BY id FOR UPDATE`,
      [orderId],
    )).rows;
    const attempt = attempts.find((row) => row.id === paymentAttemptId);
    if (!attempt) throw new OrderValidationError("The payment attempt was not found.", 404);
    if (attempts.some((row) => row.id !== paymentAttemptId &&
      (!["failed", "expired"].includes(row.status as string) ||
       row.provider_order_id != null || row.provider_payment_id != null ||
       row.checkout_signature_verified_at != null || row.captured_at != null))) {
      throw new OrderValidationError("Another payment attempt needs reconciliation.", 409);
    }
    const reservations = (await client.query(
      `SELECT id, status, expires_at <= clock_timestamp() AS is_expired FROM inventory_reservations
       WHERE order_id = $1 AND payment_attempt_id = $2 FOR UPDATE`,
      [orderId, paymentAttemptId],
    )).rows;
    if (reservations.length !== 1 || reservations[0].status !== "active" ||
        reservations[0].is_expired !== false) {
      throw new OrderValidationError("The stock reservation is no longer active.", 409);
    }
    if (typeof reservations[0].id !== "string") throw new Error("The stock reservation is invalid.");
    await validateReservationItems(client, orderId, reservations[0].id);
    if (typeof order.items_subtotal !== "string") {
      throw new Error("The order subtotal is invalid.");
    }
    const totalCents = toCents(order.items_subtotal) + shippingCents;
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0 || totalCents > 999_999_999_999) {
      throw new OrderValidationError("The quoted order total cannot be paid.", 409);
    }
    const total = formatCents(totalCents);
    const shipping = formatCents(shippingCents);
    const ensureActive = async () => {
      const active = await client.query(
        `SELECT 1 FROM inventory_reservations
         WHERE order_id = $1 AND payment_attempt_id = $2 AND status = 'active'
           AND expires_at > clock_timestamp()`,
        [orderId, paymentAttemptId],
      );
      if (active.rows.length !== 1) {
        throw new OrderValidationError("The stock reservation is no longer active.", 409);
      }
    };
    if (order.status === "pending_payment" && attempt.status === "created" &&
        order.shipping_amount === shipping && order.total_amount === total && attempt.amount === total) {
      await ensureActive();
      return { total, replayed: true };
    }
    if (order.status !== "pending_shipping" || attempt.status !== "awaiting_shipping" ||
        order.shipping_amount !== null || order.total_amount !== null || attempt.amount !== null) {
      throw new OrderValidationError("The order or payment quote has changed.", 409);
    }
    await client.query(
      `UPDATE orders SET status = 'pending_payment', shipping_amount = $2::numeric,
         total_amount = $3::numeric, updated_at = now() WHERE id = $1`,
      [orderId, shipping, total],
    );
    await client.query(
      `UPDATE payment_attempts SET status = 'created', amount = $2::numeric, updated_at = now()
       WHERE id = $1 AND order_id = $3`,
      [paymentAttemptId, total, orderId],
    );
    await ensureActive();
    await client.query(
      `INSERT INTO order_status_history
         (order_id, previous_status, new_status, transition_source, reason)
       VALUES ($1, 'pending_shipping', 'pending_payment', 'system', 'Shipping quote finalised.')`,
      [orderId],
    );
    return { total, replayed: false };
}
