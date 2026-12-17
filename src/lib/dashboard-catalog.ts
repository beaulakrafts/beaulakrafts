import "server-only";

import {
  hasPermission,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { ORDER_STATUS_LABELS, ORDER_STATUSES } from "@/lib/order-validation";

// The schema has no per-product threshold, so one store-wide value is used.
export const LOW_STOCK_THRESHOLD = 5;

export type DashboardStockItem = {
  id: string;
  name: string;
  available: number;
};

export type DashboardData = {
  products: { total: number; byStatus: { status: string; count: number }[] } | null;
  stock: {
    threshold: number;
    low: DashboardStockItem[];
    zero: DashboardStockItem[];
    lowCount: number;
    zeroCount: number;
  } | null;
  orders: {
    total: number;
    byStatus: { status: string; label: string; count: number }[];
  } | null;
  enquiries: { newCount: number; total: number } | null;
};

const PRODUCT_STATUS_ORDER = ["active", "out_of_stock", "draft", "discontinued"];

export async function getDashboardData(): Promise<DashboardData> {
  await requireAdmin();
  await requirePermission("dashboard.view");

  const [canProducts, canInventory, canOrders, canEnquiries] =
    await Promise.all([
      hasPermission("products.view"),
      hasPermission("inventory.view"),
      hasPermission("orders.view"),
      hasPermission("enquiries.view"),
    ]);

  const [products, stock, orders, enquiries] = await Promise.all([
    canProducts ? loadProducts() : null,
    canInventory ? loadStock() : null,
    canOrders ? loadOrders() : null,
    canEnquiries ? loadEnquiries() : null,
  ]);

  return { products, stock, orders, enquiries };
}

async function loadProducts(): Promise<DashboardData["products"]> {
  const result = await db.query<{ catalog_status: string; n: string }>(
    `SELECT pa.catalog_status, COUNT(*)::text AS n
     FROM product_availability AS pa
     JOIN products AS p ON p.id = pa.product_id
     WHERE p.removed_at IS NULL
     GROUP BY pa.catalog_status`,
  );
  const counts = new Map(result.rows.map((row) => [row.catalog_status, Number(row.n)]));
  const byStatus = PRODUCT_STATUS_ORDER.map((status) => ({
    status,
    count: counts.get(status) ?? 0,
  }));
  return { total: byStatus.reduce((sum, row) => sum + row.count, 0), byStatus };
}

async function loadStock(): Promise<DashboardData["stock"]> {
  const result = await db.query<{
    product_id: string;
    name: string;
    available_quantity: string;
  }>(
    `SELECT pa.product_id, p.name, pa.available_quantity::text
     FROM product_availability AS pa
     JOIN products AS p ON p.id = pa.product_id
     WHERE p.removed_at IS NULL AND pa.catalog_status IN ('active', 'out_of_stock')
       AND pa.available_quantity <= $1
     ORDER BY pa.available_quantity, lower(p.name), p.id`,
    [LOW_STOCK_THRESHOLD],
  );
  const items = result.rows.map((row) => ({
    id: row.product_id,
    name: row.name,
    available: Number(row.available_quantity),
  }));
  const zero = items.filter((item) => item.available <= 0);
  const low = items.filter((item) => item.available > 0);
  return {
    threshold: LOW_STOCK_THRESHOLD,
    low: low.slice(0, 5),
    zero: zero.slice(0, 5),
    lowCount: low.length,
    zeroCount: zero.length,
  };
}

async function loadOrders(): Promise<DashboardData["orders"]> {
  const result = await db.query<{ status: string; n: string }>(
    `SELECT status, COUNT(*)::text AS n FROM orders WHERE archived_at IS NULL GROUP BY status`,
  );
  const counts = new Map(result.rows.map((row) => [row.status, Number(row.n)]));
  const known: string[] = [...ORDER_STATUSES];
  const statuses = [
    ...known,
    ...[...counts.keys()].filter((status) => !known.includes(status)),
  ];
  const byStatus = statuses
    .map((status) => ({
      status,
      label: ORDER_STATUS_LABELS[status] ?? status,
      count: counts.get(status) ?? 0,
    }))
    .filter((row) => row.count > 0);
  return { total: byStatus.reduce((sum, row) => sum + row.count, 0), byStatus };
}

async function loadEnquiries(): Promise<DashboardData["enquiries"]> {
  const result = await db.query<{ new_count: string; total: string }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'new')::text AS new_count,
            COUNT(*)::text AS total
     FROM bulk_enquiries`,
  );
  return {
    newCount: Number(result.rows[0]?.new_count ?? 0),
    total: Number(result.rows[0]?.total ?? 0),
  };
}
