import { createHash } from "node:crypto";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { isUuid, type StockQueryClient } from "./inventory-validation.ts";
import { OrderValidationError } from "./order-validation.ts";
import { upfrontShipping } from "./upfront-shipping.ts";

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

export async function readGuestOrder(pool: CheckoutPool, orderId: string, token: unknown) {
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
    const reservation = await client.query(
      `SELECT expires_at FROM inventory_reservations
       WHERE order_id = $1 AND status = 'active' AND expires_at > clock_timestamp()`, [orderId],
    );
    const payable = upfront !== null && order.status === "pending_payment" && reservation.rows.length === 1;
    return { orderNumber: order.order_number, status: order.status, subtotal: order.items_subtotal, items,
      quote: payable ? { id: orderId, amount: upfront.amount, total: order.total_amount,
        expiresAt: reservation.rows[0].expires_at, accepted: true } : null };
  });
}
