import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import {
  getDashboardData,
  type DashboardStockItem,
} from "@/lib/dashboard-catalog";
import { AdminShell } from "./_components/admin-shell";

export const metadata: Metadata = {
  title: "Overview | BeaulaKrafts Admin",
  description: "A live summary of the BeaulaKrafts store.",
  robots: {
    index: false,
    follow: false,
  },
};

const PRODUCT_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  out_of_stock: "Out of stock",
  draft: "Draft",
  discontinued: "Discontinued",
};

function StockList({
  empty,
  items,
  total,
}: {
  empty: string;
  items: DashboardStockItem[];
  total: number;
}) {
  if (items.length === 0) return <p className="settings-note">{empty}</p>;
  return (
    <>
      <ul className="dashboard-list">
        {items.map((item) => (
          <li key={item.id}>
            <span>{item.name}</span>
            <strong>{item.available}</strong>
          </li>
        ))}
      </ul>
      {total > items.length && (
        <p className="settings-note">
          Showing {items.length} of {total}.{" "}
          <Link href="/admin/inventory">View all in Inventory</Link>
        </p>
      )}
    </>
  );
}

export default async function AdminPage() {
  let data;
  try {
    data = await getDashboardData();
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }

  const { products, stock, orders, enquiries } = data;
  const hasSections = products || stock || orders || enquiries;

  return (
    <AdminShell>
      <div className="settings-page">
        <header className="settings-header">
          <p className="admin-eyebrow">Store administration</p>
          <h1>Overview</h1>
          <p>A live summary of your catalogue, stock, orders and enquiries.</p>
        </header>

        {!hasSections && (
          <p className="settings-banner" role="status">
            Your role does not include access to any dashboard summaries.
          </p>
        )}

        {products && (
          <section className="settings-card" aria-labelledby="dash-products-title">
            <header className="settings-card-header">
              <h2 id="dash-products-title">Products</h2>
              <p>
                <Link href="/admin/products">Manage products</Link>
              </p>
            </header>
            <div className="settings-tiles">
              <div className="settings-tile">
                <span>Total products</span>
                <strong>{products.total}</strong>
              </div>
              {products.byStatus.map((row) => (
                <div className="settings-tile" key={row.status}>
                  <span>{PRODUCT_STATUS_LABELS[row.status] ?? row.status}</span>
                  <strong>{row.count}</strong>
                </div>
              ))}
            </div>
          </section>
        )}

        {stock && (
          <section className="settings-card" aria-labelledby="dash-stock-title">
            <header className="settings-card-header">
              <h2 id="dash-stock-title">Stock</h2>
              <p>
                Live products only. Low stock means {stock.threshold} or fewer
                units available.
              </p>
            </header>
            <div className="settings-tiles">
              <div className="settings-tile">
                <span>Low stock</span>
                <strong>{stock.lowCount}</strong>
              </div>
              <div className="settings-tile">
                <span>Zero stock</span>
                <strong>{stock.zeroCount}</strong>
              </div>
            </div>
            <h3 className="dashboard-subheading">Low stock products</h3>
            <StockList
              empty="No live products are running low."
              items={stock.low}
              total={stock.lowCount}
            />
            <h3 className="dashboard-subheading">Zero stock products</h3>
            <StockList
              empty="No live products are out of stock."
              items={stock.zero}
              total={stock.zeroCount}
            />
          </section>
        )}

        {orders && (
          <section className="settings-card" aria-labelledby="dash-orders-title">
            <header className="settings-card-header">
              <h2 id="dash-orders-title">Orders by status</h2>
              <p>
                <Link href="/admin/orders">View orders</Link>
              </p>
            </header>
            {orders.total === 0 ? (
              <p className="settings-note">No orders have been placed yet.</p>
            ) : (
              <div className="settings-tiles">
                {orders.byStatus.map((row) => (
                  <div className="settings-tile" key={row.status}>
                    <span>{row.label}</span>
                    <strong>{row.count}</strong>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {enquiries && (
          <section className="settings-card" aria-labelledby="dash-enquiries-title">
            <header className="settings-card-header">
              <h2 id="dash-enquiries-title">Bulk enquiries</h2>
              <p>
                <Link href="/admin/enquiries">View enquiries</Link>
              </p>
            </header>
            <div className="settings-tiles">
              <div className="settings-tile">
                <span>New enquiries</span>
                <strong>{enquiries.newCount}</strong>
              </div>
              <div className="settings-tile">
                <span>All enquiries</span>
                <strong>{enquiries.total}</strong>
              </div>
            </div>
          </section>
        )}
      </div>
    </AdminShell>
  );
}
