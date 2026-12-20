import type { StockQueryClient } from "./inventory-validation.ts";
import { OrderValidationError } from "./order-validation.ts";

// An unpaid order holds stock, so one visitor can only have a few.
const HOLDING_NOW = 3;
const UNPAID_PER_DAY = 6;

export class UnpaidOrderLimitError extends OrderValidationError {}

// Kept with the request limits, so the half-hourly job deletes these after a day.
// Orders that were paid don't count: many phones in India share one address.
export async function limitUnpaidOrders(client: StockQueryClient, visitor: string) {
  // One at a time, so orders sent together can't slip past the limit.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`unpaid-orders:${visitor}`]);
  const { rows } = await client.query(
    `SELECT count(*)::int AS unpaid,
            count(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM inventory_reservations AS r WHERE r.order_id = o.id AND r.status = 'active'
            ))::int AS holding
     FROM checkout_rate_limits AS v
     JOIN orders AS o ON v.scope = 'unpaid-order:' || o.id
     WHERE v.subject_hash = $1 AND v.window_started_at > clock_timestamp() - interval '1 day'
       AND o.paid_at IS NULL AND o.status <> 'manual_payment_review'`,
    [visitor],
  );
  if (Number(rows[0].holding) >= HOLDING_NOW || Number(rows[0].unpaid) >= UNPAID_PER_DAY) {
    throw new UnpaidOrderLimitError(
      "You have several unpaid orders. Please pay for one of them, try again later, or message us on WhatsApp.", 403,
    );
  }
}

export async function recordUnpaidOrder(client: StockQueryClient, visitor: string, orderId: string) {
  await client.query(
    `INSERT INTO checkout_rate_limits (scope, subject_hash, window_started_at, hits)
     VALUES ('unpaid-order:' || $1::text, $2, clock_timestamp(), 1)`,
    [orderId, visitor],
  );
}
