import { createHash } from "node:crypto";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import type { StockQueryClient } from "./inventory-validation.ts";
import { OrderValidationError } from "./order-validation.ts";
import { hashGuestToken } from "./guest-access.ts";

export function confirmationToken(accessToken: unknown) {
  hashGuestToken(accessToken);
  return createHash("sha256").update(`beaulakrafts-confirmation-v1:${accessToken}`).digest("hex");
}

export async function registerConfirmationAccess(client: StockQueryClient, orderId: string, accessToken: unknown) {
  const hash = hashGuestToken(confirmationToken(accessToken));
  await client.query(
    `INSERT INTO guest_payment_confirmation_access (order_id, token_hash, expires_at)
     VALUES ($1, $2, clock_timestamp() + interval '30 days')
     ON CONFLICT (order_id) DO NOTHING`, [orderId, hash],
  );
  const existing = await client.query(
    "SELECT token_hash FROM guest_payment_confirmation_access WHERE order_id = $1", [orderId],
  );
  if (existing.rows.length !== 1 || existing.rows[0].token_hash !== hash) {
    throw new OrderValidationError("Order access is unavailable.", 403);
  }
}

export async function readPaymentConfirmation(pool: CheckoutPool, token: unknown) {
  const hash = hashGuestToken(token);
  return checkoutTransaction(pool, async (client) => {
    const result = await client.query(
      `SELECT o.order_number, o.status, o.total_amount::text, o.paid_at,
              p.status AS payment_status,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'name', i.product_name_snapshot, 'quantity', i.quantity,
                  'unitPrice', i.unit_price_snapshot::text, 'lineTotal', i.line_total_snapshot::text
                ) ORDER BY i.id)
                FROM order_items i WHERE i.order_id = o.id
              ), '[]'::jsonb) AS items,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'carrier', s.carrier_name, 'number', s.tracking_number, 'url', s.tracking_url
                ) ORDER BY s.created_at, s.id)
                FROM shipments s WHERE s.order_id = o.id AND s.status <> 'cancelled'
              ), '[]'::jsonb) AS shipments
       FROM guest_payment_confirmation_access a
       JOIN orders o ON o.id = a.order_id
       JOIN LATERAL (
         SELECT status FROM payment_attempts WHERE order_id = o.id ORDER BY created_at DESC, id DESC LIMIT 1
       ) p ON true
       WHERE a.token_hash = $1 AND a.expires_at > clock_timestamp()`,
      [hash],
    );
    if (result.rows.length !== 1) throw new OrderValidationError("Order access is unavailable.", 403);
    const row = result.rows[0];
    return { orderNumber: row.order_number, status: row.status, paymentStatus: row.payment_status,
      total: row.total_amount, paid: row.paid_at != null, items: row.items,
      shipments: row.shipments };
  });
}
