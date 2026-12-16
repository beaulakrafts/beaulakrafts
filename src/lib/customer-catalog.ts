import "server-only";

import { requireAdmin, requirePermission } from "@/lib/admin-auth";
import {
  CUSTOMERS_PAGE_SIZE,
  SPEND_STATUSES,
  escapeLike,
  normaliseCustomerEmail,
  type CustomerFilters,
} from "@/lib/customer-validation";
import { db } from "@/lib/db";

export type CustomerListItem = {
  email: string;
  name: string;
  phone: string;
  totalOrders: number;
  totalSpend: string;
  lastOrderAt: string;
};

export type CustomerDetail = {
  email: string;
  name: string;
  phone: string;
  totalOrders: number;
  totalSpend: string;
  addresses: {
    type: string;
    recipientName: string;
    phone: string;
    lines: string[];
  }[];
  orders: {
    id: string;
    orderNumber: string;
    placedAt: string;
    status: string;
    total: string | null;
  }[];
};

const SORT_SQL = {
  name: "lower(name)",
  orders: "total_orders",
  spend: "total_spend",
  last_order: "last_order_at",
} as const;

const GROUPED = `
  SELECT lower(btrim(o.contact_email)) AS email,
         (array_agg(o.contact_name ORDER BY o.placed_at DESC))[1] AS name,
         (array_agg(o.contact_phone_e164 ORDER BY o.placed_at DESC))[1] AS phone,
         COUNT(*) AS total_orders,
         COALESCE(SUM(o.total_amount) FILTER (WHERE o.status = ANY($1::text[])), 0)
           AS total_spend,
         MAX(o.placed_at) AS last_order_at
  FROM orders AS o
  WHERE o.archived_at IS NULL
  GROUP BY lower(btrim(o.contact_email))`;

// Customers are read from orders: there is no separate customers table.
export async function getCustomerList(filters: CustomerFilters) {
  await requireAdmin();
  await requirePermission("orders.view");

  const values: unknown[] = [[...SPEND_STATUSES]];
  let where = "";
  if (filters.query) {
    values.push(`%${escapeLike(filters.query)}%`);
    where = `WHERE (name ILIKE $2 OR email ILIKE $2 OR phone ILIKE $2)`;
  }
  const total = await db.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM (${GROUPED}) AS c ${where}`,
    values,
  );
  values.push(CUSTOMERS_PAGE_SIZE, (filters.page - 1) * CUSTOMERS_PAGE_SIZE);
  const limit = `$${values.length - 1}`;
  const offset = `$${values.length}`;
  const direction = filters.direction === "asc" ? "ASC" : "DESC";
  const result = await db.query<{
    email: string;
    name: string;
    phone: string;
    total_orders: string;
    total_spend: string;
    last_order_at: Date;
  }>(
    `SELECT email, name, phone, total_orders::text, total_spend::text, last_order_at
     FROM (${GROUPED}) AS c ${where}
     ORDER BY ${SORT_SQL[filters.sort]} ${direction}, email
     LIMIT ${limit} OFFSET ${offset}`,
    values,
  );

  return {
    total: Number(total.rows[0].n),
    customers: result.rows.map(
      (row): CustomerListItem => ({
        email: row.email,
        name: row.name,
        phone: row.phone,
        totalOrders: Number(row.total_orders),
        totalSpend: row.total_spend,
        lastOrderAt: row.last_order_at.toISOString(),
      }),
    ),
  };
}

export async function getCustomerDetail(
  rawEmail: string,
): Promise<CustomerDetail | null> {
  await requireAdmin();
  await requirePermission("orders.view");
  const email = normaliseCustomerEmail(rawEmail);
  if (!email) return null;

  const [orders, addresses] = await Promise.all([
    db.query<{
      id: string;
      order_number: string;
      contact_name: string;
      contact_phone_e164: string;
      placed_at: Date;
      status: string;
      total_amount: string | null;
    }>(
      `SELECT id, order_number, contact_name, contact_phone_e164, placed_at,
              status, total_amount::text
       FROM orders
       WHERE lower(btrim(contact_email)) = $1 AND archived_at IS NULL
       ORDER BY placed_at DESC, id`,
      [email],
    ),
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
      `SELECT DISTINCT ON (a.address_type, a.recipient_name, a.address_line_1,
                           a.postal_code)
              a.address_type, a.recipient_name, a.phone_e164, a.address_line_1,
              a.address_line_2, a.locality, a.city, a.state_or_union_territory,
              a.postal_code
       FROM order_addresses AS a
       JOIN orders AS o ON o.id = a.order_id
       WHERE lower(btrim(o.contact_email)) = $1 AND o.archived_at IS NULL
       ORDER BY a.address_type, a.recipient_name, a.address_line_1,
                a.postal_code, o.placed_at DESC`,
      [email],
    ),
  ]);
  if (orders.rowCount === 0) return null;

  const spendStatuses = new Set<string>(SPEND_STATUSES);
  const spend = orders.rows
    .filter((o) => spendStatuses.has(o.status))
    .reduce((sum, o) => {
      if (o.total_amount === null) throw new Error("A paid order has no total amount.");
      return sum + Math.round(Number(o.total_amount) * 100);
    }, 0);

  return {
    email,
    name: orders.rows[0].contact_name,
    phone: orders.rows[0].contact_phone_e164,
    totalOrders: orders.rowCount ?? 0,
    totalSpend: (spend / 100).toFixed(2),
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
    orders: orders.rows.map((o) => ({
      id: o.id,
      orderNumber: o.order_number,
      placedAt: o.placed_at.toISOString(),
      status: o.status,
      total: o.total_amount,
    })),
  };
}
