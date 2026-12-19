import "server-only";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import {
  AdminAuthorizationError,
  hasPermission,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import { sendOrderEmails } from "@/lib/customer-emails";
import { db } from "@/lib/db";
import {
  addTrackingEvent,
  changeOrderStatus,
  confirmProviderRefunds,
  createShipment,
  decidePaymentReview,
  getOrderReservation,
  getProviderRefunds,
  recordRefundOutcome,
  requestRefund,
  shipOrder,
  updateShipment,
} from "@/lib/order-fulfilment-core";
import {
  allowedShipmentTransitions,
  formatCents,
  parseFulfilmentAction,
  permissionForAction,
  type FulfilmentAction,
} from "@/lib/order-fulfilment-validation";
import { isUuid } from "@/lib/inventory-validation";
import { PAYMENT_RECONCILIATION_ESCALATED_SQL } from "@/lib/payment-reconciliation";
import {
  ORDERS_PAGE_SIZE,
  OrderValidationError,
  allowedTransitions,
  escapeLike,
  parseStatusUpdate,
  permissionForTransition,
  type OrderFilters,
  type OrderStatus,
} from "@/lib/order-validation";

export type OrderListItem = {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  placedAt: string;
  itemCount: number;
  totalAmount: string | null;
  paymentStatus: string;
  fulfilmentStatus: string;
  paymentNeedsReconciliation: boolean;
  reconciliationReason: string | null;
};

export type OrderDetail = {
  id: string;
  orderNumber: string;
  status: string;
  allowedStatuses: OrderStatus[];
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  placedAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
  policyVersion: number | null;
  policyAcceptedAt: string | null;
  itemsSubtotal: string;
  shippingAmount: string | null;
  totalAmount: string | null;
  paymentStatus: string;
  addresses: {
    type: string;
    recipientName: string;
    phone: string;
    lines: string[];
  }[];
  items: {
    id: string;
    name: string;
    sku: string;
    unit: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }[];
  payments: {
    id: string;
    status: string;
    amount: string | null;
    capturedAt: string | null;
    failureDescription: string | null;
    hasRazorpayInitiation: boolean;
    reconciliationEscalated: boolean;
    createdAt: string;
  }[];
  shipments: {
    id: string;
    carrier: string;
    trackingNumber: string | null;
    trackingUrl: string | null;
    status: string;
    allowedStatuses: string[];
    shippedAt: string | null;
    deliveredAt: string | null;
    events: {
      id: string;
      description: string;
      location: string | null;
      eventCode: string | null;
      occurredAt: string;
    }[];
  }[];
  reviews: {
    id: string;
    status: string;
    reason: string;
    paymentAttemptId: string;
  }[];
  refunds: {
    id: string;
    paymentAttemptId: string;
    amount: string;
    status: string;
    reason: string | null;
    providerRefundId: string | null;
    createdAt: string;
    processedAt: string | null;
  }[];
  // What Razorpay has reported, while it still needs confirming.
  razorpayRefund: { amount: string; state: "ready" | "failed" | "pending" | "conflict" } | null;
  stock: { reservationStatus: string; deducted: boolean };
  capabilities: {
    canManageShipments: boolean;
    canShipOrder: boolean;
    canReviewPayments: boolean;
    canRequestRefunds: boolean;
    canReconcileStock: boolean;
  };
  history: {
    id: string;
    previousStatus: string | null;
    newStatus: string;
    source: string;
    changedBy: string | null;
    reason: string | null;
    changedAt: string;
  }[];
};

const LATEST_PAYMENT = `
  LEFT JOIN LATERAL (
    SELECT pa.status FROM payment_attempts AS pa
    WHERE pa.order_id = o.id
    ORDER BY pa.created_at DESC, pa.id DESC LIMIT 1
  ) AS lp ON true`;

const NEEDS_RECONCILIATION = `(EXISTS (
  SELECT 1 FROM payment_attempts p
  JOIN razorpay_order_initiations i ON i.payment_attempt_id = p.id
  WHERE p.order_id = o.id AND p.captured_at IS NULL
) OR EXISTS (
  SELECT 1 FROM payment_attempts p
  WHERE p.order_id = o.id AND p.captured_at IS NOT NULL AND p.status = 'manual_review'
) OR EXISTS (
  SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND ${PAYMENT_RECONCILIATION_ESCALATED_SQL}
))`;
const RECONCILIATION_REASON = `CASE
  WHEN EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.status = 'manual_review'
               AND p.manual_review_reason = 'Stock unavailable; manual resolution required.') THEN 'Stock unavailable'
  WHEN EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND p.status = 'manual_review'
               AND p.captured_at IS NOT NULL) THEN 'Captured payment - stock review'
  WHEN EXISTS (SELECT 1 FROM payment_attempts p WHERE p.order_id = o.id AND ${PAYMENT_RECONCILIATION_ESCALATED_SQL})
    THEN 'Automatic checks require manual review'
  WHEN ${NEEDS_RECONCILIATION} THEN 'Uncertain provider payment'
  ELSE NULL END`;

export async function getOrderList(filters: OrderFilters, reconciliationOnly = false) {
  await requireAdmin();
  await requirePermission("orders.view");

  const where: string[] = ["o.archived_at IS NULL"];
  const values: unknown[] = [];
  if (reconciliationOnly) where.push(NEEDS_RECONCILIATION);
  const add = (value: unknown) => {
    values.push(value);
    return `$${values.length}`;
  };

  if (filters.query) {
    const like = add(`%${escapeLike(filters.query)}%`);
    where.push(
      `(o.order_number ILIKE ${like} OR o.contact_name ILIKE ${like}
        OR o.contact_email ILIKE ${like} OR o.contact_phone_e164 ILIKE ${like})`,
    );
  }
  if (filters.from) {
    where.push(
      `o.placed_at >= (${add(filters.from)}::date)::timestamp AT TIME ZONE 'Asia/Kolkata'`,
    );
  }
  if (filters.to) {
    where.push(
      `o.placed_at < ((${add(filters.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`,
    );
  }
  if (filters.payment) {
    where.push(`COALESCE(lp.status, 'none') = ${add(filters.payment)}`);
  }
  if (filters.fulfilment) {
    where.push(`o.status = ${add(filters.fulfilment)}`);
  }
  const whereSql = where.join(" AND ");

  const total = await db.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM orders AS o ${LATEST_PAYMENT} WHERE ${whereSql}`,
    values,
  );

  const limit = add(ORDERS_PAGE_SIZE);
  const offset = add((filters.page - 1) * ORDERS_PAGE_SIZE);
  const result = await db.query<{
    id: string;
    order_number: string;
    contact_name: string;
    contact_email: string;
    placed_at: Date;
    item_count: string;
    total_amount: string | null;
    payment_status: string;
    status: string;
    payment_needs_reconciliation: boolean;
    reconciliation_reason: string | null;
  }>(
    `SELECT o.id, o.order_number, o.contact_name, o.contact_email, o.placed_at,
            COALESCE((SELECT SUM(oi.quantity) FROM order_items AS oi
                      WHERE oi.order_id = o.id), 0)::text AS item_count,
            o.total_amount::text, COALESCE(lp.status, 'none') AS payment_status,
            o.status, ${NEEDS_RECONCILIATION} AS payment_needs_reconciliation,
            ${RECONCILIATION_REASON} AS reconciliation_reason
     FROM orders AS o ${LATEST_PAYMENT}
     WHERE ${whereSql}
     ORDER BY o.placed_at DESC, o.id
     LIMIT ${limit} OFFSET ${offset}`,
    values,
  );

  return {
    total: Number(total.rows[0].n),
    orders: result.rows.map(
      (row): OrderListItem => ({
        id: row.id,
        orderNumber: row.order_number,
        customerName: row.contact_name,
        customerEmail: row.contact_email,
        placedAt: row.placed_at.toISOString(),
        itemCount: Number(row.item_count),
        totalAmount: row.total_amount,
        paymentStatus: row.payment_status,
        fulfilmentStatus: row.status,
        paymentNeedsReconciliation: row.payment_needs_reconciliation,
        reconciliationReason: row.reconciliation_reason,
      }),
    ),
  };
}

export async function getOrderDetail(id: string): Promise<OrderDetail | null> {
  await requireAdmin();
  await requirePermission("orders.view");
  if (!isUuid(id)) return null;

  const order = await db.query<{
    id: string;
    order_number: string;
    status: string;
    contact_name: string;
    contact_email: string;
    contact_phone_e164: string;
    placed_at: Date;
    paid_at: Date | null;
    cancelled_at: Date | null;
    items_subtotal: string;
    shipping_amount: string | null;
    total_amount: string | null;
    policy_version: number | null;
    policy_accepted_at: Date | null;
  }>(
    `SELECT id, order_number, status, contact_name, contact_email,
            contact_phone_e164, placed_at, paid_at, cancelled_at,
            items_subtotal::text, shipping_amount::text, total_amount::text,
            policy_version, policy_accepted_at
     FROM orders WHERE id = $1`,
    [id],
  );
  if (order.rowCount !== 1) return null;
  const row = order.rows[0];

  const [addresses, items, payments, shipments, history] = await Promise.all([
    db.query<{
      address_type: string;
      recipient_name: string;
      phone_e164: string;
      address_line_1: string;
      address_line_2: string | null;
      locality: string | null;
      city: string;
      state_or_union_territory: string;
      postal_code: string;
    }>(
      `SELECT address_type, recipient_name, phone_e164, address_line_1,
              address_line_2, locality, city, state_or_union_territory, postal_code
       FROM order_addresses WHERE order_id = $1 ORDER BY address_type`,
      [id],
    ),
    db.query<{
      id: string;
      product_name_snapshot: string;
      sku_snapshot: string;
      unit_snapshot: string;
      quantity: number;
      unit_price_snapshot: string;
      line_total_snapshot: string;
    }>(
      `SELECT id, product_name_snapshot, sku_snapshot, unit_snapshot, quantity,
              unit_price_snapshot::text, line_total_snapshot::text
       FROM order_items WHERE order_id = $1 ORDER BY created_at, id`,
      [id],
    ),
    db.query<{
      id: string;
      status: string;
      amount: string | null;
      captured_at: Date | null;
      failure_description: string | null;
      has_razorpay_initiation: boolean;
      reconciliation_escalated: boolean;
      created_at: Date;
    }>(
      `SELECT p.id, p.status, p.amount::text, p.captured_at, p.failure_description, p.created_at,
              EXISTS (SELECT 1 FROM razorpay_order_initiations i WHERE i.payment_attempt_id = p.id) AS has_razorpay_initiation,
              ${PAYMENT_RECONCILIATION_ESCALATED_SQL} AS reconciliation_escalated
       FROM payment_attempts p WHERE p.order_id = $1
       ORDER BY p.created_at DESC, p.id`,
      [id],
    ),
    db.query<{
      id: string;
      carrier_name: string;
      tracking_number: string | null;
      tracking_url: string | null;
      status: string;
      shipped_at: Date | null;
      delivered_at: Date | null;
    }>(
      `SELECT id, carrier_name, tracking_number, tracking_url, status,
              shipped_at, delivered_at
       FROM shipments WHERE order_id = $1 ORDER BY created_at, id`,
      [id],
    ),
    db.query<{
      id: string;
      previous_status: string | null;
      new_status: string;
      transition_source: string;
      display_name: string | null;
      reason: string | null;
      changed_at: Date;
    }>(
      `SELECT h.id, h.previous_status, h.new_status, h.transition_source,
              au.display_name, h.reason, h.changed_at
       FROM order_status_history AS h
       LEFT JOIN admin_users AS au ON au.id = h.admin_user_id
       WHERE h.order_id = $1
       ORDER BY h.changed_at DESC, h.id`,
      [id],
    ),
  ]);

  const [events, reviews, refunds, providerRefunds, reservation, deductions, canManageShipments, canReviewPayments, canRequestRefunds, canAdjustInventory, canUpdateOrders] =
    await Promise.all([
      db.query<{
        id: string;
        shipment_id: string;
        description: string;
        location: string | null;
        event_code: string | null;
        occurred_at: Date;
      }>(
        `SELECT e.id, e.shipment_id, e.description, e.location, e.event_code, e.occurred_at
         FROM shipment_tracking_events AS e
         JOIN shipments AS s ON s.id = e.shipment_id
         WHERE s.order_id = $1
         ORDER BY e.occurred_at DESC, e.id`,
        [id],
      ),
      db.query<{
        id: string;
        status: string;
        reason: string;
        payment_attempt_id: string;
      }>(
        `SELECT id, status, reason, payment_attempt_id
         FROM manual_payment_reviews WHERE order_id = $1 ORDER BY created_at, id`,
        [id],
      ),
      db.query<{
        id: string;
        payment_attempt_id: string;
        amount: string;
        status: string;
        reason: string | null;
        provider_refund_id: string | null;
        created_at: Date;
        processed_at: Date | null;
      }>(
        `SELECT rf.id, rf.payment_attempt_id, rf.amount::text, rf.status, rf.reason,
                rf.provider_refund_id, rf.created_at, rf.processed_at
         FROM refunds AS rf
         JOIN payment_attempts AS pa ON pa.id = rf.payment_attempt_id
         WHERE pa.order_id = $1 ORDER BY rf.created_at DESC, rf.id`,
        [id],
      ),
      getProviderRefunds(db, id),
      getOrderReservation(db, id),
      db.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM inventory_movements
         WHERE order_id = $1 AND movement_type = 'order_deduction'`,
        [id],
      ),
      hasPermission("shipments.manage"),
      hasPermission("payments.review"),
      hasPermission("refunds.request"),
      hasPermission("inventory.adjust"),
      hasPermission("orders.update"),
    ]);

  const processedRefunds = providerRefunds.filter((refund) => refund.state === "processed");
  const needsConfirming = providerRefunds.some((refund) =>
    !refund.recorded || refund.state === "conflict" ||
    reviews.rows.some((review) => review.status === "pending" && review.payment_attempt_id === refund.paymentAttemptId));

  return {
    id: row.id,
    orderNumber: row.order_number,
    status: row.status,
    allowedStatuses: [...allowedTransitions(row.status)],
    customerName: row.contact_name,
    customerEmail: row.contact_email,
    customerPhone: row.contact_phone_e164,
    placedAt: row.placed_at.toISOString(),
    paidAt: row.paid_at?.toISOString() ?? null,
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
    policyVersion: row.policy_version,
    policyAcceptedAt: row.policy_accepted_at?.toISOString() ?? null,
    itemsSubtotal: row.items_subtotal,
    shippingAmount: row.shipping_amount,
    totalAmount: row.total_amount,
    paymentStatus: payments.rows[0]?.status ?? "none",
    addresses: addresses.rows.map((a) => ({
      type: a.address_type,
      recipientName: a.recipient_name,
      phone: a.phone_e164,
      lines: [
        a.address_line_1,
        a.address_line_2,
        a.locality,
        `${a.city}, ${a.state_or_union_territory} ${a.postal_code}`,
      ].filter((line): line is string => Boolean(line)),
    })),
    items: items.rows.map((i) => ({
      id: i.id,
      name: i.product_name_snapshot,
      sku: i.sku_snapshot,
      unit: i.unit_snapshot,
      quantity: i.quantity,
      unitPrice: i.unit_price_snapshot,
      lineTotal: i.line_total_snapshot,
    })),
    payments: payments.rows.map((p) => ({
      id: p.id,
      status: p.status,
      amount: p.amount,
      capturedAt: p.captured_at?.toISOString() ?? null,
      failureDescription: p.failure_description,
      hasRazorpayInitiation: p.has_razorpay_initiation,
      reconciliationEscalated: p.reconciliation_escalated,
      createdAt: p.created_at.toISOString(),
    })),
    shipments: shipments.rows.map((s) => ({
      id: s.id,
      carrier: s.carrier_name,
      trackingNumber: s.tracking_number,
      trackingUrl: s.tracking_url,
      status: s.status,
      allowedStatuses: [...allowedShipmentTransitions(s.status)],
      shippedAt: s.shipped_at?.toISOString() ?? null,
      deliveredAt: s.delivered_at?.toISOString() ?? null,
      events: events.rows
        .filter((e) => e.shipment_id === s.id)
        .map((e) => ({
          id: e.id,
          description: e.description,
          location: e.location,
          eventCode: e.event_code,
          occurredAt: e.occurred_at.toISOString(),
        })),
    })),
    reviews: reviews.rows.map((r) => ({
      id: r.id,
      status: r.status,
      reason: r.reason,
      paymentAttemptId: r.payment_attempt_id,
    })),
    refunds: refunds.rows.map((r) => ({
      id: r.id,
      paymentAttemptId: r.payment_attempt_id,
      amount: r.amount,
      status: r.status,
      reason: r.reason,
      providerRefundId: r.provider_refund_id,
      createdAt: r.created_at.toISOString(),
      processedAt: r.processed_at?.toISOString() ?? null,
    })),
    razorpayRefund: needsConfirming ? {
      amount: formatCents(processedRefunds.reduce((sum, refund) => sum + refund.amountCents, 0)),
      state: providerRefunds.some((refund) => refund.state === "conflict") ? "conflict"
        : providerRefunds.some((refund) => refund.state === "pending") ? "pending"
        : processedRefunds.length ? "ready" : "failed",
    } : null,
    stock: {
      reservationStatus: reservation?.status ?? "none",
      deducted: Number(deductions.rows[0].n) > 0,
    },
    capabilities: { canManageShipments, canShipOrder: canManageShipments && canUpdateOrders, canReviewPayments, canRequestRefunds,
      canReconcileStock: canReviewPayments && canAdjustInventory && canUpdateOrders },
    history: history.rows.map((h) => ({
      id: h.id,
      previousStatus: h.previous_status,
      newStatus: h.new_status,
      source: h.transition_source,
      changedBy: h.display_name,
      reason: h.reason,
      changedAt: h.changed_at.toISOString(),
    })),
  };
}

export async function updateOrderStatus(id: string, body: unknown) {
  if (!isUuid(id)) {
    throw new OrderValidationError("The order was not found.", 404);
  }
  await requireAdmin();
  await requirePermission("orders.view");
  const input = parseStatusUpdate(body);
  const { adminUserId } = await requirePermission(
    permissionForTransition(input.status),
  );

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await changeOrderStatus(client, {
      orderId: id,
      status: input.status,
      expectedStatus: input.expectedStatus,
      reason: input.reason,
      adminUserId,
    });
    await client.query("COMMIT");
    revalidatePath("/admin/orders");
    after(() => sendOrderEmails(db));
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function performOrderAction(id: string, body: unknown) {
  if (!isUuid(id)) {
    throw new OrderValidationError("The order was not found.", 404);
  }
  await requireAdmin();
  await requirePermission("orders.view");
  const input: FulfilmentAction = parseFulfilmentAction(body);
  const { adminUserId } = await requirePermission(permissionForAction(input.action));
  if (input.action === "order.ship") await requirePermission("orders.update");

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    let result: unknown;
    switch (input.action) {
      case "order.ship":
        result = await shipOrder(client, id, input, adminUserId);
        break;
      case "shipment.create":
        result = await createShipment(client, id, input, adminUserId);
        break;
      case "shipment.update":
        result = await updateShipment(client, id, input, adminUserId);
        break;
      case "shipment.event":
        result = await addTrackingEvent(client, id, input, adminUserId);
        break;
      case "payment.review":
        result = await decidePaymentReview(client, id, input, adminUserId);
        break;
      case "refund.request":
        result = await requestRefund(client, id, input, adminUserId);
        break;
      case "refund.outcome":
        result = await recordRefundOutcome(client, id, input, adminUserId);
        break;
      case "refund.confirm":
        result = await confirmProviderRefunds(client, id, adminUserId);
        break;
    }
    await client.query("COMMIT");
    revalidatePath("/admin/orders");
    revalidatePath(`/admin/orders/${id}`);
    after(() => sendOrderEmails(db));
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function getOrderApiError(error: unknown) {
  if (error instanceof AdminAuthorizationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof OrderValidationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof SyntaxError) {
    return { status: 400, message: "The request body must be valid JSON." };
  }
  const code = (error as { code?: string } | null)?.code;
  if (code === "42501") {
    return {
      status: 503,
      message:
        "The application database role does not have permission to manage orders.",
    };
  }
  return { status: 500, message: "The order status could not be updated." };
}
