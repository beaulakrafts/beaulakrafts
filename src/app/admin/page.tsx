import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import {
  getDashboardData,
  type DashboardStockItem,
} from "@/lib/dashboard-catalog";
import { AdminShell } from "./_components/admin-shell";
import { Card } from "./_components/ui/card";
import { DataTable } from "./_components/ui/data-table";
import { EmptyState } from "./_components/ui/empty-state";
import { PageHeader } from "./_components/ui/page-header";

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
  discontinued: "Archived",
};

// A number with its label; a link when it opens a filtered list.
function Stat({ label, value, href }: { label: string; value: number; href?: string }) {
  const body = (
    <>
      <span>{label}</span>
      <strong>{value}</strong>
    </>
  );
  return href ? (
    <Link className="ui-stat ui-stat-link" href={href}>
      {body}
    </Link>
  ) : (
    <div className="ui-stat">{body}</div>
  );
}

function StockList({
  title,
  empty,
  items,
  total,
}: {
  title: string;
  empty: string;
  items: DashboardStockItem[];
  total: number;
}) {
  return (
    <div className="ui-stock-list">
      <h3>{title}</h3>
      <DataTable
        columns={[
          { key: "name", header: "Product", cell: (item) => item.name },
          { key: "available", header: "Available", align: "end", cell: (item) => item.available },
        ]}
        empty={<p className="ui-muted">{empty}</p>}
        label={title}
        rowKey={(item) => item.id}
        rows={items}
      />
      {total > items.length && (
        <p className="ui-muted">
          Showing {items.length} of {total}.{" "}
          <Link href="/admin/products">View all in Products</Link>
        </p>
      )}
    </div>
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
  const toPack = orders?.byStatus.find((row) => row.status === "paid")?.count ?? 0;

  return (
    <AdminShell>
      <PageHeader
        action={toPack > 0 ? { href: "/admin/orders?fulfilment=paid", label: `Orders to pack (${toPack})` } : null}
        description="A live summary of your orders, stock, catalogue and enquiries."
        title="Home"
      />

      {!hasSections && (
        <Card>
          <EmptyState title="Nothing to show">
            Your role does not include access to any dashboard summaries.
          </EmptyState>
        </Card>
      )}

      {orders && (
        <Card
          actions={<Link className="ui-button" href="/admin/orders">View orders</Link>}
          id="dash-orders"
          title="Orders by status"
        >
          {orders.total === 0 ? (
            <EmptyState title="No orders yet">Orders will appear here once customers place them.</EmptyState>
          ) : (
            <div className="ui-stats">
              {orders.byStatus.map((row) => (
                <Stat
                  href={`/admin/orders?fulfilment=${row.status}`}
                  key={row.status}
                  label={row.label}
                  value={row.count}
                />
              ))}
            </div>
          )}
        </Card>
      )}

      {stock && (
        <Card
          description={`Live products only. Low stock means ${stock.threshold} or fewer units available.`}
          id="dash-stock"
          title="Stock"
        >
          <div className="ui-stats">
            <Stat label="Low stock" value={stock.lowCount} />
            <Stat label="Zero stock" value={stock.zeroCount} />
          </div>
          <div className="ui-stock-lists">
            <StockList
              empty="No live products are running low."
              items={stock.low}
              title="Low stock products"
              total={stock.lowCount}
            />
            <StockList
              empty="No live products are out of stock."
              items={stock.zero}
              title="Zero stock products"
              total={stock.zeroCount}
            />
          </div>
        </Card>
      )}

      {products && (
        <Card
          actions={<Link className="ui-button" href="/admin/products">Manage products</Link>}
          id="dash-products"
          title="Products"
        >
          <div className="ui-stats">
            <Stat label="Total products" value={products.total} />
            {products.byStatus.map((row) => (
              <Stat key={row.status} label={PRODUCT_STATUS_LABELS[row.status] ?? row.status} value={row.count} />
            ))}
          </div>
        </Card>
      )}

      {enquiries && (
        <Card
          actions={<Link className="ui-button" href="/admin/enquiries">View enquiries</Link>}
          id="dash-enquiries"
          title="Bulk enquiries"
        >
          <div className="ui-stats">
            <Stat label="New enquiries" value={enquiries.newCount} />
            <Stat label="All enquiries" value={enquiries.total} />
          </div>
        </Card>
      )}
    </AdminShell>
  );
}
