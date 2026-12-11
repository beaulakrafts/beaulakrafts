import "server-only";

import { revalidatePath } from "next/cache";
import {
  AdminAuthorizationError,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { isUuid } from "@/lib/inventory-validation";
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
  totalAmount: string;
  paymentStatus: string;
  fulfilmentStatus: string;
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
  itemsSubtotal: string;
  shippingAmount: string;
  totalAmount: string;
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
    amount: string;
    capturedAt: string | null;
    failureDescription: string | null;
    createdAt: string;
  }[];
  shipments: {
    id: string;
    carrier: string;
    trackingNumber: string | null;
    status: string;
  }[];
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

export async function getOrderList(filters: OrderFilters) {
  await requireAdmin();
  await requirePermission("orders.view");

  const where: string[] = ["o.archived_at IS NULL"];
  const values: unknown[] = [];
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
    total_amount: string;
    payment_status: string;
    status: string;
  }>(
    `SELECT o.id, o.order_number, o.contact_name, o.contact_email, o.placed_at,
            COALESCE((SELECT SUM(oi.quantity) FROM order_items AS oi
                      WHERE oi.order_id = o.id), 0)::text AS item_count,
            o.total_amount::text, COALESCE(lp.status, 'none') AS payment_status,
            o.status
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
    shipping_amount: string;
    total_amount: string;
  }>(
    `SELECT id, order_number, status, contact_name, contact_email,
            contact_phone_e164, placed_at, paid_at, cancelled_at,
            items_subtotal::text, shipping_amount::text, total_amount::text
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
      amount: string;
      captured_at: Date | null;
      failure_description: string | null;
      created_at: Date;
    }>(
      `SELECT id, status, amount::text, captured_at, failure_description, created_at
       FROM payment_attempts WHERE order_id = $1
       ORDER BY created_at DESC, id`,
      [id],
    ),
    db.query<{
      id: string;
      carrier_name: string;
      tracking_number: string | null;
      status: string;
    }>(
      `SELECT id, carrier_name, tracking_number, status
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
      createdAt: p.created_at.toISOString(),
    })),
    shipments: shipments.rows.map((s) => ({
      id: s.id,
      carrier: s.carrier_name,
      trackingNumber: s.tracking_number,
      status: s.status,
    })),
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
    const current = await client.query<{ status: string }>(
      `SELECT status FROM orders WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (current.rowCount !== 1) {
      throw new OrderValidationError("The order was not found.", 404);
    }
    const previous = current.rows[0].status;
    if (
      previous !== input.expectedStatus ||
      !allowedTransitions(previous).includes(input.status)
    ) {
      throw new OrderValidationError(
        "The order status has changed. Refresh the page and try again.",
        409,
      );
    }

    await client.query(
      `UPDATE orders
       SET status = $2, updated_at = now(),
           cancelled_at = CASE WHEN $2 = 'cancelled' THEN now() ELSE cancelled_at END
       WHERE id = $1`,
      [id, input.status],
    );
    await client.query(
      `INSERT INTO order_status_history
         (order_id, previous_status, new_status, transition_source,
          admin_user_id, reason)
       VALUES ($1, $2, $3, 'admin', $4, $5)`,
      [id, previous, input.status, adminUserId, input.reason],
    );
    await client.query("COMMIT");
    revalidatePath("/admin/orders");
    return { id, previousStatus: previous, status: input.status };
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
