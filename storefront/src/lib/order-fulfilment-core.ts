import { OrderValidationError, allowedTransitions } from "./order-validation.ts";
import type { OrderStatus } from "./order-validation.ts";
import type { StockQueryClient } from "./inventory-validation.ts";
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

const DEFAULT_LOCATION = "MAIN";

async function rows(client: Client, sql: string, params: unknown[] = []) {
  return (await client.query(sql, params)).rows;
}

function conflict(message: string): never {
  throw new OrderValidationError(message, 409);
}

async function lockOrder(client: Client, orderId: string) {
  const found = await rows(
    client,
    `SELECT id, status, order_number FROM orders WHERE id = $1 FOR UPDATE`,
    [orderId],
  );
  if (found.length !== 1) {
    throw new OrderValidationError("The order was not found.", 404);
  }
  return {
    id: found[0].id as string,
    status: found[0].status as string,
    orderNumber: found[0].order_number as string,
  };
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
     ORDER BY product_id, order_item_id`,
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
    `SELECT id, status FROM inventory_reservations
     WHERE order_id = $1
     ORDER BY (status = 'active') DESC, (status = 'confirmed') DESC,
              created_at DESC, id
     LIMIT 1`,
    [orderId],
  );
  if (found.length === 0) return null;
  return { id: found[0].id as string, status: found[0].status as ReservationState };
}

// Reserves available stock for every line, or fails without side effects.
export async function reserveOrderStock(client: Client, orderId: string) {
  const existing = await getOrderReservation(client, orderId);
  if (existing && (existing.status === "active" || existing.status === "confirmed")) {
    return { reservationId: existing.id, created: false };
  }

  const items = await rows(
    client,
    `SELECT id, product_id, quantity FROM order_items
     WHERE order_id = $1 ORDER BY product_id, id`,
    [orderId],
  );
  if (items.length === 0) conflict("The order has no items to reserve.");
  const products = new Set<string>();
  for (const item of items) {
    const productId = item.product_id as string | null;
    if (!productId) conflict("An item on this order no longer has a product.");
    if (products.has(productId!)) {
      conflict("This order lists the same product twice and cannot be reserved automatically.");
    }
    products.add(productId!);
  }

  const location = await rows(
    client,
    `SELECT id FROM inventory_locations WHERE code = $1 AND is_active`,
    [DEFAULT_LOCATION],
  );
  if (location.length !== 1) conflict("The default stock location is not available.");
  const locationId = location[0].id as string;

  const lines: ReservationItem[] = [];
  for (const item of items) {
    const quantity = Number(item.quantity);
    const balance = await lockBalance(client, locationId, item.product_id as string);
    const available = balance ? balance.onHand - balance.reserved : 0;
    if (!balance || available < quantity) {
      conflict(
        `Not enough stock to reserve: ${available} available, ${quantity} needed.`,
      );
    }
    lines.push({
      reservationId: "",
      orderItemId: item.id as string,
      locationId,
      productId: item.product_id as string,
      quantity,
    });
  }

  const created = await rows(
    client,
    `INSERT INTO inventory_reservations (order_id, status, expires_at)
     VALUES ($1, 'active', now() + interval '15 minutes') RETURNING id`,
    [orderId],
  );
  const reservationId = created[0].id as string;
  for (const line of lines) {
    await client.query(
      `INSERT INTO inventory_reservation_items
         (reservation_id, order_id, order_item_id, location_id, product_id, quantity)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [reservationId, orderId, line.orderItemId, locationId, line.productId, line.quantity],
    );
    await client.query(
      `UPDATE inventory_balances
       SET quantity_reserved = quantity_reserved + $3, updated_at = now()
       WHERE location_id = $1 AND product_id = $2`,
      [locationId, line.productId, line.quantity],
    );
  }
  return { reservationId, created: true };
}

// Turns an active reservation into a stock deduction. Safe to call again:
// a confirmed reservation is left alone.
export async function deductReservedStock(
  client: Client,
  orderId: string,
  adminUserId: string,
) {
  const reservation = await getOrderReservation(client, orderId);
  if (!reservation || reservation.status !== "active") {
    if (reservation?.status === "confirmed") return { deducted: false };
    conflict("There is no active stock reservation for this order.");
  }
  for (const item of await reservationItems(client, reservation!.id)) {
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
        `order:${orderId}:deduct:${item.orderItemId}`,
        "Order moved to processing",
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
  await client.query(
    `UPDATE inventory_reservations
     SET status = 'confirmed', resolved_at = now() WHERE id = $1`,
    [reservation!.id],
  );
  return { deducted: true };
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
  if (reservation?.status === "active") {
    for (const item of await reservationItems(client, reservation.id)) {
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
    await client.query(
      `UPDATE inventory_reservations
       SET status = 'released', resolved_at = now() WHERE id = $1`,
      [reservation.id],
    );
    result.released = true;
  }

  const deducted = await rows(
    client,
    `SELECT d.location_id, d.product_id, d.order_item_id, -d.quantity_delta AS quantity
     FROM inventory_movements AS d
     WHERE d.order_id = $1 AND d.movement_type = 'order_deduction'
       AND NOT EXISTS (
         SELECT 1 FROM inventory_movements AS r
         WHERE r.order_id = d.order_id AND r.order_item_id = d.order_item_id
           AND r.movement_type = 'return')
     ORDER BY d.product_id, d.order_item_id`,
    [orderId],
  );
  for (const item of deducted) {
    const locationId = item.location_id as string;
    const productId = item.product_id as string;
    const quantity = Number(item.quantity);
    const balance = await lockBalance(client, locationId, productId);
    if (!balance) conflict("The stock balance for a returned item is missing.");
    const after = balance!.onHand + quantity;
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
        `order:${orderId}:return:${item.order_item_id as string}`,
        reason.slice(0, 500),
        adminUserId,
      ],
    );
    await client.query(
      `UPDATE inventory_balances SET quantity_on_hand = $3, updated_at = now()
       WHERE location_id = $1 AND product_id = $2`,
      [locationId, productId, after],
    );
    result.returned += quantity;
  }
  return result;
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
    await reserveOrderStock(client, input.orderId);
    await deductReservedStock(client, input.orderId, input.adminUserId);
  } else if (input.status === "cancelled") {
    if (liveShipments.length > 0) {
      conflict("Cancel this order's shipments before cancelling the order.");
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
  input: Extract<FulfilmentAction, { action: "shipment.create" }>,
  adminUserId: string,
) {
  const order = await lockOrder(client, orderId);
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
    `Shipment created: ${input.carrierName} ${input.trackingNumber}`,
  );
  return { shipmentId: created[0].id as string };
}

export async function updateShipment(
  client: Client,
  orderId: string,
  input: Extract<FulfilmentAction, { action: "shipment.update" }>,
  adminUserId: string,
) {
  const order = await lockOrder(client, orderId);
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
    `SELECT r.status, r.payment_attempt_id, pa.status AS attempt_status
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
  const fulfil = input.decision === "fulfil";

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
