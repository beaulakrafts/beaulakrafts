import { OrderValidationError, allowedTransitions } from "./order-validation.ts";
import type { OrderStatus } from "./order-validation.ts";
import { isUuid, type StockQueryClient } from "./inventory-validation.ts";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import {
  REFUNDABLE_ATTEMPT_STATUSES,
  REFUND_TRACKED_ORDER_STATUSES,
  SHIPMENT_ORDER_STATUSES,
  allowedShipmentTransitions,
  formatCents,
  isShipmentFinal,
  refundAttemptStatus,
  toCents,
  type FulfilmentAction,
} from "./order-fulfilment-validation.ts";

// All functions run inside the caller's transaction and lock the order row
// first, so concurrent or repeated requests are serialised.
type Client = StockQueryClient;
type Row = Record<string, unknown>;

async function rows(client: Client, sql: string, params: unknown[] = []) {
  return (await client.query(sql, params)).rows;
}

function conflict(message: string): never {
  throw new OrderValidationError(message, 409);
}

async function lockOrder(client: Client, orderId: string) {
  const found = await rows(
    client,
    `SELECT id, status, order_number, paid_at FROM orders WHERE id = $1 FOR UPDATE`,
    [orderId],
  );
  if (found.length !== 1) {
    throw new OrderValidationError("The order was not found.", 404);
  }
  return {
    id: found[0].id as string,
    status: found[0].status as string,
    orderNumber: found[0].order_number as string,
    paidAt: found[0].paid_at,
  };
}

export type ProviderRefund = {
  id: string;
  paymentAttemptId: string;
  amountCents: number;
  state: "processed" | "failed" | "pending" | "conflict";
  recorded: boolean;
};

// The refunds Razorpay has told us about, one entry for each refund.
export async function getProviderRefunds(client: Client, orderId: string): Promise<ProviderRefund[]> {
  const found = await rows(client,
    `SELECT e.provider_refund_id AS id, e.payment_attempt_id, max(e.amount_paise)::text AS amount,
            CASE WHEN bool_or(e.contradicts_history OR NOT e.details_match) THEN 'conflict'
                 WHEN bool_or(e.provider_status = 'processed') THEN 'processed'
                 WHEN bool_or(e.provider_status = 'failed') THEN 'failed'
                 ELSE 'pending' END AS state,
            EXISTS (SELECT 1 FROM refunds r WHERE r.provider_refund_id = e.provider_refund_id
                    AND r.payment_attempt_id = e.payment_attempt_id AND r.status <> 'pending') AS recorded
     FROM provider_refund_events AS e
     JOIN payment_attempts AS p ON p.id = e.payment_attempt_id
     WHERE p.order_id = $1
     GROUP BY e.provider_refund_id, e.payment_attempt_id
     ORDER BY min(e.created_at), e.provider_refund_id`, [orderId]);
  return found.map((row) => ({
    id: row.id as string,
    paymentAttemptId: row.payment_attempt_id as string,
    amountCents: Number(row.amount),
    state: row.state as ProviderRefund["state"],
    recorded: row.recorded === true,
  }));
}

async function assertProviderRefundsRecorded(client: Client, orderId: string) {
  const refunds = await getProviderRefunds(client, orderId);
  if (refunds.some((refund) => !refund.recorded || refund.state === "conflict")) {
    conflict("Razorpay has reported a refund on this order. Confirm it under Refunds first.");
  }
}

// Appends an audit row. previous = new records an action that left the
// order status unchanged (shipment, refund request, etc.).
async function recordHistory(
  client: Client,
  orderId: string,
  previous: string,
  next: string,
  adminUserId: string,
  reason: string,
) {
  await client.query(
    `INSERT INTO order_status_history
       (order_id, previous_status, new_status, transition_source,
        admin_user_id, reason)
     VALUES ($1, $2, $3, 'admin', $4, $5)`,
    [orderId, previous, next, adminUserId, reason.slice(0, 500)],
  );
}

async function setOrderStatus(
  client: Client,
  orderId: string,
  status: string,
  paidAt = false,
) {
  await client.query(
    `UPDATE orders
     SET status = $2, updated_at = now(),
         cancelled_at = CASE WHEN $2 = 'cancelled' THEN now() ELSE cancelled_at END,
         paid_at = CASE WHEN $3 THEN COALESCE(paid_at, now()) ELSE paid_at END
     WHERE id = $1`,
    [orderId, status, paidAt],
  );
}

// ---------------------------------------------------------------- inventory

type ReservationItem = {
  reservationId: string;
  orderItemId: string;
  locationId: string;
  productId: string;
  quantity: number;
};

async function reservationItems(client: Client, reservationId: string) {
  const found = await rows(
    client,
    `SELECT order_item_id, location_id, product_id, quantity
     FROM inventory_reservation_items
     WHERE reservation_id = $1
     ORDER BY product_id, location_id, order_item_id`,
    [reservationId],
  );
  return found.map(
    (row): ReservationItem => ({
      reservationId,
      orderItemId: row.order_item_id as string,
      locationId: row.location_id as string,
      productId: row.product_id as string,
      quantity: Number(row.quantity),
    }),
  );
}

export async function validateReservationItems(client: Client, orderId: string, reservationId: string) {
  const [items, lines] = await Promise.all([
    rows(client, `SELECT id, product_id, quantity FROM order_items WHERE order_id = $1`, [orderId]),
    reservationItems(client, reservationId),
  ]);
  if (items.length === 0 || lines.length === 0) {
    conflict("The reservation does not cover the order items.");
  }
  const expected = new Map<string, { productId: string; quantity: number; allocated: number }>();
  for (const item of items) {
    const quantity = Number(item.quantity);
    if (typeof item.id !== "string" || typeof item.product_id !== "string" ||
        !Number.isSafeInteger(quantity) || quantity < 1 || expected.has(item.id)) {
      conflict("The order contains invalid reservation items.");
    }
    expected.set(item.id, { productId: item.product_id, quantity, allocated: 0 });
  }
  const allocations = new Set<string>();
  for (const line of lines) {
    const item = expected.get(line.orderItemId);
    const key = `${line.orderItemId}:${line.locationId}`;
    if (!item || item.productId !== line.productId || typeof line.locationId !== "string" ||
        !line.locationId || !Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
        allocations.has(key)) {
      conflict("The reservation contains invalid allocations.");
    }
    allocations.add(key);
    item.allocated += line.quantity;
    if (!Number.isSafeInteger(item.allocated) || item.allocated > item.quantity) {
      conflict("The reservation does not match the ordered quantities.");
    }
  }
  if ([...expected.values()].some((item) => item.allocated !== item.quantity)) {
    conflict("The reservation does not match the ordered quantities.");
  }
  return lines;
}

async function lockBalance(client: Client, locationId: string, productId: string) {
  const found = await rows(
    client,
    `SELECT quantity_on_hand, quantity_reserved FROM inventory_balances
     WHERE location_id = $1 AND product_id = $2 FOR UPDATE`,
    [locationId, productId],
  );
  if (found.length !== 1) return null;
  return {
    onHand: Number(found[0].quantity_on_hand),
    reserved: Number(found[0].quantity_reserved),
  };
}

export type ReservationState = "none" | "active" | "confirmed" | "released" | "expired";

export async function getOrderReservation(client: Client, orderId: string) {
  const found = await rows(
    client,
    `SELECT id, status, payment_attempt_id, expires_at <= clock_timestamp() AS is_expired FROM inventory_reservations
     WHERE order_id = $1
     ORDER BY (status = 'active') DESC, (status = 'confirmed') DESC,
              created_at DESC, id
     LIMIT 1`,
    [orderId],
  );
  if (found.length === 0) return null;
  return {
    id: found[0].id as string,
    status: found[0].status as ReservationState,
    paymentAttemptId: found[0].payment_attempt_id as string | null,
    isExpired: found[0].is_expired === true,
  };
}

// The caller must use a transaction; this function also locks the order.
export async function reserveOrderStock(
  client: Client,
  orderId: string,
  options?: { paymentAttemptId: string },
) {
  await lockOrder(client, orderId);
  const existing = await getOrderReservation(client, orderId);
  if (existing && (existing.status === "active" || existing.status === "confirmed") &&
      options && existing.paymentAttemptId !== options.paymentAttemptId) {
    conflict("The existing reservation belongs to a different payment attempt.");
  }
  if (existing?.status === "active") {
    if (existing.isExpired) conflict("The stock reservation has expired.");
    await validateReservationItems(client, orderId, existing.id);
    const active = await rows(
      client,
      `SELECT 1 FROM inventory_reservations
       WHERE id = $1 AND status = 'active' AND expires_at > clock_timestamp()`,
      [existing.id],
    );
    if (!active.length) conflict("The stock reservation has expired.");
    return { reservationId: existing.id, created: false };
  }
  if (existing?.status === "confirmed") {
    return { reservationId: existing.id, created: false };
  }

  const lines = await availableStockAllocation(client, orderId);
  const created = await rows(
    client,
    options
      ? `INSERT INTO inventory_reservations (order_id, payment_attempt_id, status, expires_at)
         VALUES ($1, $2, 'active', now() + interval '15 minutes') RETURNING id`
      : `INSERT INTO inventory_reservations (order_id, status, expires_at)
         VALUES ($1, 'active', now() + interval '15 minutes') RETURNING id`,
    options ? [orderId, options.paymentAttemptId] : [orderId],
  );
  const reservationId = created[0].id as string;
  for (const line of lines) {
    await client.query(
      `INSERT INTO inventory_reservation_items
         (reservation_id, order_id, order_item_id, location_id, product_id, quantity)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [reservationId, orderId, line.orderItemId, line.locationId, line.productId, line.quantity],
    );
    await client.query(
      `UPDATE inventory_balances
       SET quantity_reserved = quantity_reserved + $3, updated_at = now()
       WHERE location_id = $1 AND product_id = $2`,
      [line.locationId, line.productId, line.quantity],
    );
  }
  return { reservationId, created: true };
}

async function availableStockAllocation(client: Client, orderId: string): Promise<ReservationItem[]> {
  const items = await rows(
    client,
    `SELECT id, product_id, quantity FROM order_items
     WHERE order_id = $1 ORDER BY product_id, id`,
    [orderId],
  );
  if (items.length === 0) conflict("The order has no items to reserve.");
  const products = new Set<string>();
  for (const item of items) {
    const productId = item.product_id;
    if (typeof item.id !== "string" || typeof productId !== "string" || !productId ||
        !Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) < 1) {
      conflict("The order contains invalid reservation items.");
    }
    if (products.has(productId)) {
      conflict("This order lists the same product twice and cannot be reserved automatically.");
    }
    products.add(productId);
  }

  const candidates = await rows(
    client,
    `SELECT b.product_id, b.location_id
     FROM inventory_balances AS b
     JOIN inventory_locations AS l ON l.id = b.location_id
     WHERE b.product_id = ANY($1::uuid[]) AND l.is_active
     ORDER BY b.product_id, b.location_id`,
    [[...products]],
  );
  const candidateLocationIds = [...new Set(candidates.map((candidate) => candidate.location_id as string))];
  const lockedLocations = await rows(
    client,
    `SELECT public.lock_active_inventory_locations($1::uuid[]) AS id`,
    [candidateLocationIds],
  );
  const activeLocations = new Set(lockedLocations.map((location) => location.id));
  const availableByProduct = new Map<string, { locationId: string; available: number }[]>();
  for (const candidate of candidates) {
    const productId = candidate.product_id as string;
    const locationId = candidate.location_id as string;
    if (!activeLocations.has(locationId)) continue;
    const balances = await rows(
      client,
      `SELECT b.quantity_on_hand, b.quantity_reserved
       FROM inventory_balances AS b
       JOIN inventory_locations AS l ON l.id = b.location_id
       WHERE b.product_id = $1 AND b.location_id = $2 AND l.is_active
       FOR UPDATE OF b`,
      [productId, locationId],
    );
    if (!balances.length) continue;
    const available = Number(balances[0].quantity_on_hand) - Number(balances[0].quantity_reserved);
    if (!Number.isSafeInteger(available) || available < 0) {
      conflict("Stock balances are inconsistent. Review inventory first.");
    }
    const locations = availableByProduct.get(productId) ?? [];
    locations.push({ locationId, available });
    availableByProduct.set(productId, locations);
  }

  const lines: ReservationItem[] = [];
  for (const item of items) {
    const requested = Number(item.quantity);
    let remaining = requested;
    for (const location of availableByProduct.get(item.product_id as string) ?? []) {
      const quantity = Math.min(remaining, location.available);
      if (quantity > 0) {
        lines.push({
          reservationId: "",
          orderItemId: item.id as string,
          locationId: location.locationId,
          productId: item.product_id as string,
          quantity,
        });
        remaining -= quantity;
      }
      if (remaining === 0) break;
    }
    if (remaining !== 0) {
      conflict(`Not enough stock to reserve: ${requested - remaining} available, ${requested} needed.`);
    }
  }

  return lines;
}

// Turns an active reservation into a stock deduction. Safe to call again:
// a confirmed reservation is left alone.
export async function deductReservedStock(
  client: Client,
  orderId: string,
  adminUserId: string | null,
  lateCapture?: { paymentAttemptId: string },
) {
  const reservation = await getOrderReservation(client, orderId);
  if (!reservation || reservation.status !== "active") {
    if (reservation?.status === "confirmed") return { deducted: false };
    conflict("There is no active stock reservation for this order.");
  }
  if (lateCapture) {
    const order = await lockOrder(client, orderId);
    const verified = await rows(
      client,
      `SELECT 1 FROM payment_attempts p JOIN manual_payment_reviews r ON r.payment_attempt_id = p.id
       WHERE p.id = $1 AND p.order_id = $2 AND p.status = 'manual_review'
         AND p.captured_at IS NOT NULL AND p.provider_order_id IS NOT NULL
         AND p.provider_payment_id IS NOT NULL AND r.status = 'pending' FOR UPDATE OF p, r`,
      [lateCapture.paymentAttemptId, orderId],
    );
    if (!adminUserId || order.status !== "manual_payment_review" ||
        reservation!.paymentAttemptId !== lateCapture.paymentAttemptId || verified.length !== 1) {
      conflict("The captured payment must be reviewed before reconciling stock.");
    }
  } else if (reservation!.isExpired) {
    conflict("The stock reservation has expired.");
  }
  const lines = await validateReservationItems(client, orderId, reservation!.id);
  if (lateCapture) {
    const locationIds = [...new Set(lines.map((line) => line.locationId))].sort();
    const locked = await rows(client, "SELECT public.lock_active_inventory_locations($1::uuid[]) AS id", [locationIds]);
    if (locked.length !== locationIds.length) conflict("A reserved location is no longer active.");
  }
  const priorDeductions = await rows(
    client,
    `SELECT 1 FROM inventory_movements
     WHERE order_id = $1 AND movement_type = 'order_deduction' LIMIT 1`,
    [orderId],
  );
  if (priorDeductions.length) conflict("This order already has stock deductions.");
  for (const item of lines) {
    const balance = await lockBalance(client, item.locationId, item.productId);
    if (!balance || balance.onHand < item.quantity || balance.reserved < item.quantity) {
      conflict("Reserved stock is no longer available. Review inventory first.");
    }
    const after = balance!.onHand - item.quantity;
    await client.query(
      `INSERT INTO inventory_movements
         (location_id, product_id, movement_type, quantity_delta, quantity_after,
          order_id, order_item_id, reservation_id, idempotency_key, reason, created_by)
       VALUES ($1, $2, 'order_deduction', $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        item.locationId,
        item.productId,
        -item.quantity,
        after,
        orderId,
        item.orderItemId,
        reservation!.id,
        `order:${orderId}:deduct:${item.orderItemId}:${item.locationId}`,
        adminUserId ? "Order moved to processing" : "Verified payment captured",
        adminUserId,
      ],
    );
    await client.query(
      `UPDATE inventory_balances
       SET quantity_on_hand = $3, quantity_reserved = quantity_reserved - $4,
           updated_at = now()
       WHERE location_id = $1 AND product_id = $2`,
      [item.locationId, item.productId, after, item.quantity],
    );
  }
  const confirmed = await rows(
    client,
    `UPDATE inventory_reservations
     SET status = 'confirmed', resolved_at = now()
     WHERE id = $1 AND status = 'active' AND (expires_at > clock_timestamp() OR $2::boolean)
     RETURNING id`,
    [reservation!.id, Boolean(lateCapture)],
  );
  if (confirmed.length !== 1) conflict("The stock reservation has expired.");
  return { deducted: true };
}

async function releaseReservationLines(client: Client, reservationId: string) {
  const lines = await reservationItems(client, reservationId);
  if (!lines.length) conflict("The reservation has no stock allocations.");
  for (const item of lines) {
    const balance = await lockBalance(client, item.locationId, item.productId);
    if (!balance || balance.reserved < item.quantity) {
      conflict("Reserved stock is inconsistent. Review inventory first.");
    }
    await client.query(
      `UPDATE inventory_balances
       SET quantity_reserved = quantity_reserved - $3, updated_at = now()
       WHERE location_id = $1 AND product_id = $2`,
      [item.locationId, item.productId, item.quantity],
    );
  }
}

async function validateCompleteDeductions(client: Client, orderId: string) {
  const found = await rows(
    client,
    `SELECT i.id, i.quantity,
       COALESCE(SUM(-m.quantity_delta) FILTER (WHERE m.movement_type = 'order_deduction'), 0)::bigint AS deducted,
       COUNT(*) FILTER (WHERE m.movement_type = 'order_deduction' AND m.quantity_delta >= 0)::bigint AS invalid,
       COUNT(*) FILTER (WHERE m.movement_type = 'return')::bigint AS returns
     FROM order_items i LEFT JOIN inventory_movements m
       ON m.order_id = i.order_id AND m.order_item_id = i.id
     WHERE i.order_id = $1 GROUP BY i.id, i.quantity`,
    [orderId],
  );
  const unlinked = await rows(client,
    `SELECT 1 FROM inventory_movements WHERE order_id = $1
     AND movement_type IN ('order_deduction', 'return') AND order_item_id IS NULL LIMIT 1`, [orderId]);
  if (!found.length || unlinked.length || found.some((row) =>
    Number(row.deducted) !== Number(row.quantity) || Number(row.invalid) !== 0 || Number(row.returns) !== 0)) {
    conflict("Stock deductions do not completely match this order.");
  }
}

export async function reconcilePaidOrderStock(
  pool: CheckoutPool, orderId: string, adminUserId: string, stockChecked: boolean,
) {
  if (!isUuid(orderId) || !isUuid(adminUserId)) throw new OrderValidationError("Order not found.", 404);
  if (!stockChecked) {
    throw new OrderValidationError("Confirm that you have the items before reconciling stock.", 400);
  }
  return checkoutTransaction(pool, async (client) => {
    const order = await lockOrder(client, orderId);
    const allAttempts = await rows(client, "SELECT id FROM payment_attempts WHERE order_id = $1 ORDER BY id FOR UPDATE", [orderId]);
    if (allAttempts.length !== 1) conflict("A unique captured payment attempt is required.");
    const attempts = await rows(
      client,
      `SELECT p.id, p.status, p.captured_at, p.provider_order_id, p.provider_payment_id,
              r.id AS review_id, r.status AS review_status
       FROM payment_attempts p JOIN manual_payment_reviews r ON r.payment_attempt_id = p.id
       WHERE p.order_id = $1 ORDER BY p.id FOR UPDATE OF p, r`, [orderId],
    );
    if (attempts.length !== 1) conflict("A unique captured payment review is required.");
    const attempt = attempts[0];
    const prior = await rows(client, "SELECT payment_attempt_id FROM paid_stock_reconciliations WHERE order_id = $1", [orderId]);
    if (prior.length) {
      if (prior[0].payment_attempt_id !== attempt.id ||
          !["paid", "processing", "partially_shipped", "shipped", "delivered"].includes(order.status)) {
        conflict("The reconciled order has changed.");
      }
      await validateCompleteDeductions(client, orderId);
      return { outcome: "reconciled", replayed: true };
    }
    if (order.status !== "manual_payment_review" || order.paidAt != null ||
        attempt.status !== "manual_review" || attempt.captured_at == null ||
        typeof attempt.provider_order_id !== "string" || typeof attempt.provider_payment_id !== "string" ||
        attempt.review_status !== "pending") {
      conflict("The order is not awaiting captured-payment stock reconciliation.");
    }
    const refunds = await rows(client,
      "SELECT 1 FROM refunds WHERE payment_attempt_id = $1 AND status IN ('pending', 'processed') LIMIT 1",
      [attempt.id]);
    if (refunds.length) conflict("Refund activity must be reconciled before allocating stock.");
    const providerRefunds = await rows(client,
      "SELECT 1 FROM provider_refund_events WHERE payment_attempt_id = $1 LIMIT 1", [attempt.id]);
    if (providerRefunds.length) conflict("Provider refund activity requires manual reconciliation before allocating stock.");
    await client.query("SAVEPOINT paid_stock_reconciliation");
    try {
      const reservation = await getOrderReservation(client, orderId);
      if (reservation?.status === "active") {
        await deductReservedStock(client, orderId, adminUserId, { paymentAttemptId: attempt.id as string });
      } else if (reservation?.status === "confirmed") {
        await validateCompleteDeductions(client, orderId);
      } else {
        const previous = await rows(client,
          `SELECT 1 FROM inventory_movements WHERE order_id = $1
           AND movement_type IN ('order_deduction', 'return') LIMIT 1`, [orderId]);
        if (previous.length) conflict("Existing stock movements require manual inventory review.");
        const allocations = await availableStockAllocation(client, orderId);
        for (const line of allocations) {
          const balance = await lockBalance(client, line.locationId, line.productId);
          if (!balance || balance.onHand - balance.reserved < line.quantity) {
            conflict("Stock changed during reconciliation.");
          }
          const after = balance.onHand - line.quantity;
          await client.query(
            `INSERT INTO inventory_movements
               (location_id, product_id, movement_type, quantity_delta, quantity_after,
                order_id, order_item_id, idempotency_key, reason, created_by)
             VALUES ($1, $2, 'order_deduction', $3, $4, $5, $6, $7, $8, $9)`,
            [line.locationId, line.productId, -line.quantity, after, orderId, line.orderItemId,
              `order:${orderId}:deduct:${line.orderItemId}:${line.locationId}`,
              "Captured payment stock reconciliation", adminUserId],
          );
          await client.query(
            `UPDATE inventory_balances SET quantity_on_hand = $3, updated_at = now()
             WHERE location_id = $1 AND product_id = $2`, [line.locationId, line.productId, after],
          );
        }
      }
      await validateCompleteDeductions(client, orderId);
      await client.query(
        `INSERT INTO paid_stock_reconciliations (order_id, payment_attempt_id, admin_user_id)
         VALUES ($1, $2, $3)`, [orderId, attempt.id, adminUserId],
      );
    } catch (error) {
      await client.query("ROLLBACK TO SAVEPOINT paid_stock_reconciliation");
      if (!(error instanceof OrderValidationError)) throw error;
      if (error.message.startsWith("Not enough stock to reserve:")) {
        await client.query(
          "UPDATE payment_attempts SET manual_review_reason = $2, updated_at = now() WHERE id = $1",
          [attempt.id, "Stock unavailable; manual resolution required."],
        );
      }
      await recordHistory(client, orderId, order.status, order.status, adminUserId,
        `Captured payment stock reconciliation requires manual resolution: ${error.message}`);
      return { outcome: "manual_resolution", reason: error.message, replayed: false };
    }
    await client.query(
      `UPDATE manual_payment_reviews SET status = 'resolved_fulfilled', reviewed_by = $2,
       reviewed_at = now(), resolved_at = now(), updated_at = now() WHERE id = $1`,
      [attempt.review_id, adminUserId],
    );
    await client.query(
      "UPDATE payment_attempts SET status = 'captured', manual_review_reason = NULL, updated_at = now() WHERE id = $1",
      [attempt.id],
    );
    await setOrderStatus(client, orderId, "paid", true);
    await recordHistory(client, orderId, order.status, "paid", adminUserId,
      "Verified capture stock reconciled.");
    return { outcome: "reconciled", replayed: false };
  });
}

// Releases a reservation that was never deducted, or returns stock that was
// deducted. Items that were never deducted are never restocked.
export async function releaseOrderStock(
  client: Client,
  orderId: string,
  adminUserId: string,
  reason: string,
) {
  const result = { released: false, returned: 0 };
  const reservation = await getOrderReservation(client, orderId);
  if (reservation?.status === "active" && reservation.paymentAttemptId) {
    const pending = await rows(
      client,
      "SELECT 1 FROM razorpay_order_initiations WHERE payment_attempt_id = $1",
      [reservation.paymentAttemptId],
    );
    if (pending.length) conflict("The payment must be reconciled before releasing its reservation.");
  }
  const activeLines = reservation?.status === "active"
    ? await reservationItems(client, reservation.id) : [];
  if (reservation?.status === "active" && !activeLines.length) {
    conflict("The reservation has no stock allocations.");
  }
  const deducted = await rows(
    client,
    `SELECT d.location_id, d.product_id, d.order_item_id,
            SUM(-d.quantity_delta)::bigint AS deducted,
            bool_or(d.quantity_delta >= 0) AS invalid_deduction,
            (SELECT COALESCE(SUM(r.quantity_delta), 0)::bigint
             FROM inventory_movements AS r
             WHERE r.order_id = $1 AND r.order_item_id = d.order_item_id
               AND r.location_id = d.location_id AND r.product_id = d.product_id
               AND r.movement_type = 'return') AS returned,
            (SELECT count(*)::bigint FROM inventory_movements AS r
             WHERE r.order_id = $1 AND r.order_item_id = d.order_item_id
               AND r.location_id = d.location_id AND r.product_id = d.product_id
               AND r.movement_type = 'return' AND r.quantity_delta <= 0) AS invalid_returns
     FROM inventory_movements AS d
     WHERE d.order_id = $1 AND d.movement_type = 'order_deduction'
     GROUP BY d.location_id, d.product_id, d.order_item_id
     ORDER BY d.product_id, d.location_id, d.order_item_id`,
    [orderId],
  );
  const balances = new Map<string, { productId: string; locationId: string; onHand: number; reserved: number }>();
  for (const line of activeLines) {
    const key = `${line.productId}:${line.locationId}`;
    balances.set(key, { productId: line.productId, locationId: line.locationId, onHand: 0, reserved: 0 });
  }
  for (const item of deducted) {
    const productId = item.product_id as string;
    const locationId = item.location_id as string;
    const key = `${productId}:${locationId}`;
    balances.set(key, { productId, locationId, onHand: 0, reserved: 0 });
  }
  for (const [key, entry] of [...balances.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const balance = await lockBalance(client, entry.locationId, entry.productId);
    if (!balance) conflict("A stock balance for this order is missing.");
    balances.set(key, { ...entry, ...balance! });
  }
  if (reservation?.status === "active") {
    for (const line of activeLines) {
      const balance = balances.get(`${line.productId}:${line.locationId}`)!;
      if (balance.reserved < line.quantity) conflict("Reserved stock is inconsistent. Review inventory first.");
      await client.query(
        `UPDATE inventory_balances
         SET quantity_reserved = quantity_reserved - $3, updated_at = now()
         WHERE location_id = $1 AND product_id = $2`,
        [line.locationId, line.productId, line.quantity],
      );
      balance.reserved -= line.quantity;
    }
    await client.query(
      `UPDATE inventory_reservations
       SET status = 'released', resolved_at = now() WHERE id = $1`,
      [reservation.id],
    );
    result.released = true;
  }
  for (const item of deducted) {
    const locationId = item.location_id as string;
    const productId = item.product_id as string;
    const deductedQuantity = Number(item.deducted);
    const returnedQuantity = Number(item.returned);
    if (item.invalid_deduction === true || Number(item.invalid_returns) !== 0 ||
        !Number.isSafeInteger(deductedQuantity) || deductedQuantity < 1 ||
        !Number.isSafeInteger(returnedQuantity) || returnedQuantity < 0 ||
        returnedQuantity > deductedQuantity) {
      conflict("Stock return movements are inconsistent. Review inventory first.");
    }
    const quantity = deductedQuantity - returnedQuantity;
    if (quantity === 0) continue;
    const balance = balances.get(`${productId}:${locationId}`)!;
    const after = balance.onHand + quantity;
    await client.query(
      `INSERT INTO inventory_movements
         (location_id, product_id, movement_type, quantity_delta, quantity_after,
          order_id, order_item_id, idempotency_key, reason, created_by)
       VALUES ($1, $2, 'return', $3, $4, $5, $6, $7, $8, $9)`,
      [
        locationId,
        productId,
        quantity,
        after,
        orderId,
        item.order_item_id,
        `order:${orderId}:return:${item.order_item_id as string}:${locationId}:${returnedQuantity}`,
        reason.slice(0, 500),
        adminUserId,
      ],
    );
    balance.onHand = after;
    await client.query(
      `UPDATE inventory_balances SET quantity_on_hand = $3, updated_at = now()
       WHERE location_id = $1 AND product_id = $2`,
      [locationId, productId, after],
    );
    result.returned += quantity;
  }
  return result;
}

// The order lock serializes expiry with all paths using the same lock order.
// providerConfirmedUnpaid is only for callers that have just asked Razorpay and
// found no payment for this order, so a started payment no longer blocks release.
export async function expireOrderReservationInTransaction(
  client: Client, orderId: string, reservationId: string, options: { providerConfirmedUnpaid?: boolean } = {},
) {
  const order = await lockOrder(client, orderId);
  const reservations = await rows(
    client,
    `SELECT status, payment_attempt_id, expires_at <= clock_timestamp() AS is_expired
     FROM inventory_reservations WHERE id = $1 AND order_id = $2 FOR UPDATE`,
    [reservationId, orderId],
  );
  if (reservations.length !== 1) throw new OrderValidationError("The reservation was not found.", 404);
  const reservation = reservations[0];
  if (reservation.status !== "active") return { released: false };
  if (order.paidAt != null || !["pending_shipping", "pending_payment", "payment_failed", "expired_payment"].includes(order.status)) {
    return { released: false };
  }
  if (typeof reservation.payment_attempt_id !== "string") {
    conflict("The reservation has no payment attempt. Review it before releasing stock.");
  }
  const attempts = await rows(
    client,
    `SELECT id, status, provider_order_id, provider_payment_id, checkout_signature_verified_at, captured_at
     FROM payment_attempts WHERE order_id = $1 ORDER BY id FOR UPDATE`,
    [orderId],
  );
  const attempt = attempts.find((row) => row.id === reservation.payment_attempt_id);
  if (!attempt) conflict("The reservation payment attempt was not found.");
  const initiation = await rows(
    client,
    `SELECT 1 FROM razorpay_order_initiations WHERE payment_attempt_id = $1`,
    [reservation.payment_attempt_id],
  );
  if (initiation.length && !options.providerConfirmedUnpaid) conflict("The payment must be reconciled before releasing its reservation.");
  if (attempts.some((row) =>
    !["awaiting_shipping", "created", "failed", "expired"].includes(row.status as string) ||
    (row.id !== reservation.payment_attempt_id &&
      !["failed", "expired"].includes(row.status as string)) ||
    (row.provider_order_id != null && !options.providerConfirmedUnpaid) || row.provider_payment_id != null ||
    row.checkout_signature_verified_at != null || row.captured_at != null)) {
    conflict("The payment must be reconciled before releasing its reservation.");
  }
  const failed = attempt.status === "failed";
  if (!failed && reservation.is_expired !== true) return { released: false };
  await releaseReservationLines(client, reservationId);
  await client.query(
    `UPDATE inventory_reservations SET status = $2, resolved_at = now() WHERE id = $1`,
    [reservationId, failed ? "released" : "expired"],
  );
  if (attempt.status === "awaiting_shipping" || attempt.status === "created") {
    await client.query(
      `UPDATE payment_attempts SET status = 'expired', updated_at = now() WHERE id = $1`,
      [reservation.payment_attempt_id],
    );
  }
  const nextStatus = failed ? "payment_failed" : "expired_payment";
  if (order.status === "pending_shipping" || order.status === "pending_payment") {
    await setOrderStatus(client, orderId, nextStatus);
    await client.query(
      `INSERT INTO order_status_history
         (order_id, previous_status, new_status, transition_source, reason)
       VALUES ($1, $2, $3, 'reservation_expiry', $4)`,
      [orderId, order.status, nextStatus, failed ? "Payment failed; reservation released." : "Reservation expired."],
    );
  }
  return { released: true };
}

export async function expireOrderReservation(pool: CheckoutPool, orderId: string, reservationId: string) {
  return checkoutTransaction(pool, (client) => expireOrderReservationInTransaction(client, orderId, reservationId));
}

// ------------------------------------------------------------ order status

export async function changeOrderStatus(
  client: Client,
  input: {
    orderId: string;
    status: OrderStatus;
    expectedStatus: string;
    reason: string;
    adminUserId: string;
  },
) {
  const order = await lockOrder(client, input.orderId);
  await assertProviderRefundsRecorded(client, input.orderId);
  if (
    order.status !== input.expectedStatus ||
    !allowedTransitions(order.status).includes(input.status)
  ) {
    conflict("The order status has changed. Refresh the page and try again.");
  }

  const shipments = await rows(
    client,
    `SELECT status FROM shipments WHERE order_id = $1`,
    [input.orderId],
  );
  const liveShipments = shipments.filter((row) => row.status !== "cancelled");
  if (input.status === "processing") {
    const reservation = await getOrderReservation(client, input.orderId);
    const existing = reservation?.status === "confirmed" ? [] : await rows(client,
      `SELECT 1 FROM inventory_movements WHERE order_id = $1 AND movement_type = 'order_deduction' LIMIT 1`,
      [input.orderId]);
    const reconciled = existing.length ? await rows(client,
      "SELECT 1 FROM paid_stock_reconciliations WHERE order_id = $1", [input.orderId]) : [];
    if (reconciled.length) {
      await validateCompleteDeductions(client, input.orderId);
    } else {
      await reserveOrderStock(client, input.orderId);
      await deductReservedStock(client, input.orderId, input.adminUserId);
    }
  } else if (input.status === "cancelled") {
    if (liveShipments.length > 0) {
      conflict("Cancel this order's shipments before cancelling the order.");
    }
    if (order.status === "pending_shipping") {
      const attempts = await rows(
        client,
        `SELECT status, provider_order_id, provider_payment_id, checkout_signature_verified_at, captured_at
         FROM payment_attempts WHERE order_id = $1 FOR UPDATE`,
        [input.orderId],
      );
      if (attempts.some((attempt) =>
        !["awaiting_shipping", "failed", "expired"].includes(attempt.status as string) ||
        attempt.provider_order_id != null || attempt.provider_payment_id != null ||
        attempt.checkout_signature_verified_at != null || attempt.captured_at != null)) {
        conflict("The payment must be reconciled before cancelling this order.");
      }
      await client.query(
        `UPDATE payment_attempts SET status = 'expired', updated_at = now()
         WHERE order_id = $1 AND status = 'awaiting_shipping'`,
        [input.orderId],
      );
    }
    await releaseOrderStock(
      client,
      input.orderId,
      input.adminUserId,
      `Order cancelled: ${input.reason}`,
    );
  } else if (
    (input.status === "partially_shipped" ||
      input.status === "shipped" ||
      input.status === "delivered") &&
    liveShipments.length === 0
  ) {
    conflict("Create a shipment before marking the order shipped or delivered.");
  }

  await setOrderStatus(client, input.orderId, input.status);
  await recordHistory(
    client,
    input.orderId,
    order.status,
    input.status,
    input.adminUserId,
    input.reason,
  );
  return { id: input.orderId, previousStatus: order.status, status: input.status };
}

// ---------------------------------------------------------------- shipments

function isUniqueViolation(error: unknown) {
  return (error as { code?: string } | null)?.code === "23505";
}

async function lockShipment(client: Client, orderId: string, shipmentId: string) {
  const found = await rows(
    client,
    `SELECT id, status, shipped_at FROM shipments
     WHERE id = $1 AND order_id = $2 FOR UPDATE`,
    [shipmentId, orderId],
  );
  if (found.length !== 1) {
    throw new OrderValidationError("The shipment was not found.", 404);
  }
  return {
    id: found[0].id as string,
    status: found[0].status as string,
    shippedAt: found[0].shipped_at as Date | null,
  };
}

export async function createShipment(
  client: Client,
  orderId: string,
  input: {
    carrierName: string;
    trackingNumber: string | null;
    trackingUrl: string | null;
    status: "label_created" | "shipped";
  },
  adminUserId: string,
) {
  const order = await lockOrder(client, orderId);
  await assertProviderRefundsRecorded(client, orderId);
  if (!(SHIPMENT_ORDER_STATUSES as readonly string[]).includes(order.status)) {
    conflict("Shipments can only be created once the order is processing.");
  }
  let created: Row[];
  try {
    created = await rows(
      client,
      `INSERT INTO shipments
         (order_id, carrier_name, tracking_number, tracking_url, status, shipped_at)
       VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 = 'shipped' THEN now() END)
       RETURNING id`,
      [orderId, input.carrierName, input.trackingNumber, input.trackingUrl, input.status],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      conflict("A shipment with this carrier and tracking number already exists.");
    }
    throw error;
  }
  await recordHistory(
    client,
    orderId,
    order.status,
    order.status,
    adminUserId,
    `Shipment created: ${input.carrierName} ${input.trackingNumber ?? input.trackingUrl}`,
  );
  return { shipmentId: created[0].id as string };
}

// Takes a paid or processing order straight to shipped with its tracking details.
export async function shipOrder(
  client: Client,
  orderId: string,
  input: Extract<FulfilmentAction, { action: "order.ship" }>,
  adminUserId: string,
) {
  const order = await lockOrder(client, orderId);
  if (order.status !== "paid" && order.status !== "processing") {
    conflict("Only a paid order that has not been shipped can be sent. Refresh the page.");
  }
  const change = (expectedStatus: string, status: OrderStatus) =>
    changeOrderStatus(client, {
      orderId, expectedStatus, status, adminUserId, reason: "Tracking details added.",
    });
  if (order.status === "paid") await change("paid", "processing");
  const shipment = await createShipment(client, orderId, { ...input, status: "shipped" }, adminUserId);
  await change("processing", "shipped");
  return shipment;
}

export async function updateShipment(
  client: Client,
  orderId: string,
  input: Extract<FulfilmentAction, { action: "shipment.update" }>,
  adminUserId: string,
) {
  const order = await lockOrder(client, orderId);
  await assertProviderRefundsRecorded(client, orderId);
  const shipment = await lockShipment(client, orderId, input.shipmentId);
  if (shipment.status !== input.expectedStatus) {
    conflict("The shipment has changed. Refresh the page and try again.");
  }
  if (isShipmentFinal(shipment.status)) {
    conflict("A delivered or cancelled shipment cannot be changed.");
  }
  if (
    input.status !== null &&
    !allowedShipmentTransitions(shipment.status).includes(input.status)
  ) {
    conflict("That shipment status change is not allowed.");
  }
  try {
    await client.query(
      `UPDATE shipments SET
         carrier_name = COALESCE($3, carrier_name),
         tracking_number = COALESCE($4, tracking_number),
         tracking_url = COALESCE($5, tracking_url),
         status = COALESCE($6, status),
         shipped_at = CASE WHEN $6 = 'shipped' THEN COALESCE(shipped_at, now())
                           ELSE shipped_at END,
         delivered_at = CASE WHEN $6 = 'delivered' THEN now() ELSE delivered_at END,
         updated_at = now()
       WHERE id = $1 AND order_id = $2`,
      [
        shipment.id,
        orderId,
        input.carrierName,
        input.trackingNumber,
        input.trackingUrl,
        input.status,
      ],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      conflict("A shipment with this carrier and tracking number already exists.");
    }
    throw error;
  }
  const changes = [
    input.status && `status ${shipment.status} → ${input.status}`,
    (input.carrierName || input.trackingNumber || input.trackingUrl) &&
      "tracking details updated",
  ].filter(Boolean);
  await recordHistory(
    client,
    orderId,
    order.status,
    order.status,
    adminUserId,
    `Shipment ${shipment.id.slice(0, 8)}: ${changes.join(", ")}`,
  );
  return { shipmentId: shipment.id, status: input.status ?? shipment.status };
}

export async function addTrackingEvent(
  client: Client,
  orderId: string,
  input: Extract<FulfilmentAction, { action: "shipment.event" }>,
  adminUserId: string,
) {
  const order = await lockOrder(client, orderId);
  const shipment = await lockShipment(client, orderId, input.shipmentId);
  if (shipment.status === "cancelled") {
    conflict("Tracking events cannot be added to a cancelled shipment.");
  }
  const key = `admin:${input.idempotencyKey}`;
  const inserted = await rows(
    client,
    `INSERT INTO shipment_tracking_events
       (shipment_id, provider_event_id, event_code, description, location, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT DO NOTHING RETURNING id`,
    [shipment.id, key, input.eventCode, input.description, input.location, input.occurredAt],
  );
  if (inserted.length === 0) {
    const prior = await rows(
      client,
      `SELECT event_code, description, location, occurred_at
       FROM shipment_tracking_events
       WHERE shipment_id = $1 AND provider_event_id = $2`,
      [shipment.id, key],
    );
    if (
      prior.length === 1 &&
      prior[0].event_code === input.eventCode &&
      prior[0].description === input.description &&
      prior[0].location === input.location &&
      new Date(prior[0].occurred_at as Date | string).getTime() ===
        input.occurredAt.getTime()
    ) {
      return { eventId: null, replayed: true };
    }
    conflict("This tracking event request was already used.");
  }
  await recordHistory(
    client,
    orderId,
    order.status,
    order.status,
    adminUserId,
    `Tracking event added to shipment ${shipment.id.slice(0, 8)}: ${input.description}`,
  );
  return { eventId: inserted[0].id as string, replayed: false };
}

// ------------------------------------------------------------ payment review

export async function decidePaymentReview(
  client: Client,
  orderId: string,
  input: Extract<FulfilmentAction, { action: "payment.review" }>,
  adminUserId: string,
) {
  const order = await lockOrder(client, orderId);
  if (!["manual_payment_review", "refund_pending"].includes(order.status)) {
    conflict("This order is not waiting for a payment review.");
  }
  const found = await rows(
    client,
    `SELECT r.status, r.payment_attempt_id, pa.status AS attempt_status, pa.captured_at, pa.provider_order_id
     FROM manual_payment_reviews AS r
     JOIN payment_attempts AS pa ON pa.id = r.payment_attempt_id
     WHERE r.id = $1 AND r.order_id = $2 FOR UPDATE OF r, pa`,
    [input.reviewId, orderId],
  );
  if (found.length !== 1) {
    throw new OrderValidationError("The payment review was not found.", 404);
  }
  if (found[0].status !== "pending") {
    conflict("This payment review has already been decided.");
  }
  if (found[0].attempt_status !== "manual_review") {
    conflict("The payment is no longer waiting for review.");
  }
  const attemptId = found[0].payment_attempt_id as string;
  const providerRefunds = await rows(client,
    "SELECT 1 FROM provider_refund_events WHERE payment_attempt_id = $1 LIMIT 1", [attemptId]);
  if (providerRefunds.length) conflict("Provider refund activity requires manual reconciliation.");
  const fulfil = input.decision === "fulfil";
  if (fulfil) {
    const reservation = await getOrderReservation(client, orderId);
    if (found[0].provider_order_id != null) {
      const guest = await rows(client, "SELECT 1 FROM guest_order_access WHERE order_id = $1", [orderId]);
      if (guest.length) conflict("The guest reservation must be reconciled using the stock review action.");
    }
    if (reservation?.paymentAttemptId === attemptId) {
      const initiation = await rows(
        client, "SELECT 1 FROM razorpay_order_initiations WHERE payment_attempt_id = $1", [attemptId],
      );
      if (initiation.length && found[0].captured_at == null) {
        conflict("Verify the provider capture before accepting fulfilment.");
      }
      if (reservation.status !== "confirmed" &&
          (reservation.status !== "active" || reservation.isExpired)) {
        conflict("The guest reservation must be reconciled before accepting fulfilment.");
      }
      await deductReservedStock(client, orderId, adminUserId);
    }
  }

  await client.query(
    `UPDATE manual_payment_reviews
     SET status = $2, reviewed_by = $3, reviewed_at = now(),
         resolved_at = CASE WHEN $2 = 'resolved_fulfilled' THEN now() END,
         updated_at = now()
     WHERE id = $1`,
    [input.reviewId, fulfil ? "resolved_fulfilled" : "refund_pending", adminUserId],
  );
  await client.query(
    `UPDATE payment_attempts SET status = $2, updated_at = now() WHERE id = $1`,
    [attemptId, fulfil ? "captured" : "refund_pending"],
  );
  const next = fulfil ? "paid" : "refund_pending";
  const orderStatus = (await getOrderRefundStatus(client, orderId)) ?? next;
  await setOrderStatus(client, orderId, orderStatus, fulfil);
  await recordHistory(
    client,
    orderId,
    order.status,
    orderStatus,
    adminUserId,
    `Payment review: ${fulfil ? "accept payment and fulfil" : "refund"}. ${input.note}`,
  );
  return { status: orderStatus };
}

// ------------------------------------------------------------------- refunds

async function getOrderRefundStatus(
  client: Client,
  orderId: string,
): Promise<OrderStatus | null> {
  const attempts = await rows(
    client,
    `SELECT pa.amount::text AS amount, pa.status,
            (pa.captured_at IS NOT NULL) AS was_captured,
            COALESCE(SUM(r.amount) FILTER (WHERE r.status = 'processed'), 0)::text
              AS processed,
            COALESCE(SUM(r.amount) FILTER (WHERE r.status = 'pending'), 0)::text
              AS pending
     FROM payment_attempts AS pa
     LEFT JOIN refunds AS r ON r.payment_attempt_id = pa.id
     WHERE pa.order_id = $1
     GROUP BY pa.id, pa.amount, pa.status, pa.captured_at`,
    [orderId],
  );
  const reviews = await rows(
    client,
    `SELECT
       EXISTS (
         SELECT 1 FROM manual_payment_reviews
         WHERE order_id = $1 AND status = 'refund_pending'
       ) AS refund_pending,
       EXISTS (
         SELECT 1 FROM manual_payment_reviews
         WHERE order_id = $1 AND status = 'pending'
       ) AS pending`,
    [orderId],
  );

  let hasPendingRefund = reviews[0]?.refund_pending === true;
  let hasPendingReview = reviews[0]?.pending === true;
  let processedTotal = 0;
  let capturedAttempts = 0;
  let allCapturedAttemptsRefunded = true;

  for (const attempt of attempts) {
    const processed = toCents(attempt.processed as string);
    const pending = toCents(attempt.pending as string);
    processedTotal += processed;
    hasPendingRefund ||= pending > 0 || attempt.status === "refund_pending";
    hasPendingReview ||= attempt.status === "manual_review";

    if (attempt.was_captured === true) {
      capturedAttempts += 1;
      if (processed < toCents(attempt.amount as string)) {
        allCapturedAttemptsRefunded = false;
      }
    }
  }

  if (hasPendingRefund) return "refund_pending";
  if (hasPendingReview) return "manual_payment_review";
  if (capturedAttempts > 0 && allCapturedAttemptsRefunded) return "refunded";
  if (processedTotal > 0) return "partially_refunded";
  return null;
}

async function refundTotals(client: Client, attemptId: string) {
  const found = await rows(
    client,
    `SELECT
       COALESCE(SUM(amount) FILTER (WHERE status = 'processed'), 0)::text AS processed,
       COALESCE(SUM(amount) FILTER (WHERE status = 'pending'), 0)::text AS pending
     FROM refunds WHERE payment_attempt_id = $1`,
    [attemptId],
  );
  return {
    processed: toCents(found[0].processed as string),
    pending: toCents(found[0].pending as string),
  };
}

// Records that a refund was requested. No provider is contacted and no money
// moves; the refund must be issued in the Razorpay dashboard.
export async function requestRefund(
  client: Client,
  orderId: string,
  input: Extract<FulfilmentAction, { action: "refund.request" }>,
  adminUserId: string,
) {
  const order = await lockOrder(client, orderId);
  await assertProviderRefundsRecorded(client, orderId);
  const attempt = await rows(
    client,
    `SELECT status, amount::text FROM payment_attempts
     WHERE id = $1 AND order_id = $2 FOR UPDATE`,
    [input.paymentAttemptId, orderId],
  );
  if (attempt.length !== 1) {
    throw new OrderValidationError("The payment was not found.", 404);
  }

  const prior = await rows(
    client,
    `SELECT id, payment_attempt_id, amount::text, reason
     FROM refunds WHERE idempotency_key = $1`,
    [input.idempotencyKey],
  );
  if (prior.length === 1) {
    if (
      prior[0].payment_attempt_id !== input.paymentAttemptId ||
      toCents(prior[0].amount as string) !== input.amountCents ||
      prior[0].reason !== input.reason
    ) {
      conflict("This refund request was already used.");
    }
    return { refundId: prior[0].id as string, replayed: true };
  }

  const status = attempt[0].status as string;
  if (status === "manual_review") {
    conflict("Decide the payment review before recording a refund.");
  }
  if (!(REFUNDABLE_ATTEMPT_STATUSES as readonly string[]).includes(status)) {
    conflict("Only captured payments can be refunded.");
  }
  const amountCents = toCents(attempt[0].amount as string);
  const totals = await refundTotals(client, input.paymentAttemptId);
  const remaining = amountCents - totals.processed - totals.pending;
  if (input.amountCents > remaining) {
    conflict(`The refund exceeds the refundable balance of ₹${formatCents(Math.max(remaining, 0))}.`);
  }

  const created = await rows(
    client,
    `INSERT INTO refunds
       (payment_attempt_id, idempotency_key, amount, reason, requested_by)
     VALUES ($1, $2, $3::numeric, $4, $5)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      input.paymentAttemptId,
      input.idempotencyKey,
      formatCents(input.amountCents),
      input.reason,
      adminUserId,
    ],
  );
  if (created.length === 0) {
    const concurrentPrior = await rows(
      client,
      `SELECT id, payment_attempt_id, amount::text, reason
       FROM refunds WHERE idempotency_key = $1`,
      [input.idempotencyKey],
    );
    if (
      concurrentPrior.length !== 1 ||
      concurrentPrior[0].payment_attempt_id !== input.paymentAttemptId ||
      toCents(concurrentPrior[0].amount as string) !== input.amountCents ||
      concurrentPrior[0].reason !== input.reason
    ) {
      conflict("This refund request was already used.");
    }
    return { refundId: concurrentPrior[0].id as string, replayed: true };
  }

  await client.query(
    `UPDATE payment_attempts SET status = 'refund_pending', updated_at = now()
     WHERE id = $1`,
    [input.paymentAttemptId],
  );
  const tracked = (REFUND_TRACKED_ORDER_STATUSES as readonly string[]).includes(
    order.status,
  );
  const orderRefundStatus = tracked
    ? await getOrderRefundStatus(client, orderId)
    : null;
  const nextOrderStatus = orderRefundStatus ?? order.status;
  if (nextOrderStatus !== order.status) {
    await setOrderStatus(client, orderId, nextOrderStatus);
  }
  await recordHistory(
    client,
    orderId,
    order.status,
    nextOrderStatus,
    adminUserId,
    `Refund of ₹${formatCents(input.amountCents)} requested (not yet issued): ${input.reason}`,
  );
  return { refundId: created[0].id as string, replayed: false };
}

// Records the outcome of a refund that an admin issued in the Razorpay
// dashboard. The provider refund ID is stored as evidence.
export async function recordRefundOutcome(
  client: Client,
  orderId: string,
  input: Extract<FulfilmentAction, { action: "refund.outcome" }>,
  adminUserId: string,
) {
  const order = await lockOrder(client, orderId);
  await assertProviderRefundsRecorded(client, orderId);
  const found = await rows(
    client,
    `SELECT rf.status, rf.amount::text, rf.payment_attempt_id,
            pa.amount::text AS attempt_amount
     FROM refunds AS rf
     JOIN payment_attempts AS pa ON pa.id = rf.payment_attempt_id
     WHERE rf.id = $1 AND pa.order_id = $2 FOR UPDATE OF rf, pa`,
    [input.refundId, orderId],
  );
  if (found.length !== 1) {
    throw new OrderValidationError("The refund was not found.", 404);
  }
  if (found[0].status !== "pending") {
    conflict("This refund has already been recorded.");
  }
  const attemptId = found[0].payment_attempt_id as string;
  const refundCents = toCents(found[0].amount as string);

  try {
    await client.query(
      `UPDATE refunds
       SET status = $2, provider_refund_id = $3,
           processed_at = CASE WHEN $2 = 'processed' THEN now() END
       WHERE id = $1`,
      [input.refundId, input.outcome, input.providerRefundId],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      conflict("This Razorpay refund ID is already recorded.");
    }
    throw error;
  }

  const totals = await refundTotals(client, attemptId);
  const attemptStatus = refundAttemptStatus(
    toCents(found[0].attempt_amount as string),
    totals.processed,
    totals.pending,
  );
  let orderStatus = order.status;
  if (attemptStatus) {
    await client.query(
      `UPDATE payment_attempts SET status = $2, updated_at = now() WHERE id = $1`,
      [attemptId, attemptStatus],
    );
  }
  if (attemptStatus === "refunded") {
    await client.query(
      `UPDATE manual_payment_reviews
       SET status = 'resolved_refunded', resolved_at = now(), updated_at = now()
       WHERE payment_attempt_id = $1 AND status = 'refund_pending'`,
      [attemptId],
    );
  }
  const tracked = (REFUND_TRACKED_ORDER_STATUSES as readonly string[]).includes(
    order.status,
  );
  const orderRefundStatus = tracked
    ? await getOrderRefundStatus(client, orderId)
    : null;
  if (
    orderRefundStatus &&
    (input.outcome !== "failed" || order.status === "refund_pending")
  ) {
    orderStatus = orderRefundStatus;
    if (orderStatus !== order.status) await setOrderStatus(client, orderId, orderStatus);
  }
  await recordHistory(
    client,
    orderId,
    order.status,
    orderStatus,
    adminUserId,
    input.outcome === "processed"
      ? `Refund of ₹${formatCents(refundCents)} recorded as issued (${input.providerRefundId}). ${input.note}`
      : `Refund of ₹${formatCents(refundCents)} recorded as failed. ${input.note}`,
  );
  return { status: input.outcome, paymentStatus: attemptStatus };
}

// Records refunds that Razorpay has already reported as finished, then lets the
// order carry on (part refund or failed refund) or closes it (full refund).
export async function confirmProviderRefunds(client: Client, orderId: string, adminUserId: string) {
  const order = await lockOrder(client, orderId);
  const refunds = await getProviderRefunds(client, orderId);
  if (!refunds.length) conflict("Razorpay has not reported a refund on this order.");
  if (refunds.some((refund) => refund.state === "conflict")) {
    conflict("Razorpay's refund details do not match this order. Check the payment in the Razorpay dashboard.");
  }
  if (refunds.some((refund) => refund.state === "pending")) {
    conflict("Razorpay is still processing a refund. Try again once it has finished.");
  }
  const attempts = await rows(
    client,
    `SELECT id, amount::text, captured_at FROM payment_attempts
     WHERE order_id = $1 ORDER BY id FOR UPDATE`,
    [orderId],
  );
  const attemptId = refunds[0].paymentAttemptId;
  const attempt = attempts.find((row) => row.id === attemptId);
  if (!attempt || attempts.some((row) => row.id !== attemptId && row.captured_at != null)) {
    conflict("This order has more than one payment. Check them in the Razorpay dashboard.");
  }
  if (attempt!.captured_at == null) {
    conflict("The payment is not confirmed yet. Check the Razorpay status first.");
  }

  // Finished refunds go first, so a retried refund gets the owner's request, not the failed try.
  const processed = refunds.filter((refund) => refund.state === "processed");
  const failed = refunds.filter((refund) => refund.state === "failed");
  for (const refund of [...processed, ...failed].filter((entry) => !entry.recorded)) {
    const amount = formatCents(refund.amountCents);
    // Use the request the owner already recorded for this amount, if there is one.
    let target = await rows(
      client,
      `SELECT id FROM refunds WHERE payment_attempt_id = $1 AND status = 'pending' AND amount = $2::numeric
       ORDER BY created_at, id LIMIT 1`,
      [attemptId, amount],
    );
    if (!target.length) {
      target = await rows(
        client,
        `INSERT INTO refunds (payment_attempt_id, idempotency_key, amount, reason, requested_by)
         VALUES ($1, $2, $3::numeric, 'Refunded in Razorpay', $4) RETURNING id`,
        [attemptId, `razorpay:${refund.id}`, amount, adminUserId],
      );
    }
    await client.query(
      `UPDATE refunds SET status = $3, provider_refund_id = $2,
         processed_at = CASE WHEN $3 = 'processed' THEN now() END WHERE id = $1`,
      [target[0].id, refund.id, refund.state],
    );
  }

  const amountCents = toCents(attempt!.amount as string);
  const totals = await refundTotals(client, attemptId);
  if (totals.processed > amountCents) {
    conflict("The recorded refunds add up to more than the payment. Check them in the Razorpay dashboard.");
  }
  const full = totals.processed === amountCents;
  const onHold = ["manual_payment_review", "refund_pending", "partially_refunded"];
  let next = order.status;
  if (full) {
    if ((REFUND_TRACKED_ORDER_STATUSES as readonly string[]).includes(order.status)) next = "refunded";
  } else if (totals.pending > 0) {
    if (order.status === "manual_payment_review") next = "refund_pending";
  } else if (onHold.includes(order.status)) {
    // Go back to where the order was before the refund put it on hold.
    const before = await rows(
      client,
      `SELECT previous_status FROM order_status_history
       WHERE order_id = $1 AND new_status = ANY($2::text[])
         AND previous_status IS NOT NULL AND previous_status <> ALL($2::text[])
       ORDER BY changed_at DESC, id LIMIT 1`,
      [orderId, onHold],
    );
    const previous = before[0]?.previous_status as string | undefined;
    if (!previous || !["paid", "processing", "cancelled"].includes(previous)) {
      conflict("This payment arrived too late to keep the stock, so the order can't go ahead. Refund the rest in Razorpay, then confirm it here.");
    }
    next = previous!;
  }

  await client.query(
    "UPDATE payment_attempts SET status = $2, updated_at = now() WHERE id = $1",
    [attemptId, refundAttemptStatus(amountCents, totals.processed, totals.pending)],
  );
  await client.query(
    `UPDATE manual_payment_reviews
     SET status = $2, reviewed_by = COALESCE(reviewed_by, $3), reviewed_at = COALESCE(reviewed_at, now()),
         resolved_at = now(), updated_at = now()
     WHERE payment_attempt_id = $1 AND (status = 'pending' OR (status = 'refund_pending' AND $2 = 'resolved_refunded'))`,
    [attemptId, full ? "resolved_refunded" : "resolved_fulfilled", adminUserId],
  );
  if (next !== order.status) await setOrderStatus(client, orderId, next);
  await recordHistory(
    client, orderId, order.status, next, adminUserId,
    processed.length
      ? `Razorpay refund confirmed: ₹${formatCents(totals.processed)} of ₹${formatCents(amountCents)} refunded.`
      : "Razorpay refund failed. No money was sent back.",
  );
  return { status: next, refunded: formatCents(totals.processed) };
}
