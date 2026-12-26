import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { formatAdminMoney } from "@/lib/admin-money";
import { getOrderList } from "@/lib/order-catalog";
import {
  ORDERS_PAGE_SIZE,
  ORDER_STATUSES,
  ORDER_STATUS_LABELS,
  PAYMENT_STATUSES,
  PAYMENT_STATUS_LABELS,
  parseOrderFilters,
} from "@/lib/order-validation";
import { AdminShell } from "../_components/admin-shell";
import { Card } from "../_components/ui/card";
import { DataTable } from "../_components/ui/data-table";
import { EmptyState } from "../_components/ui/empty-state";
import { PageHeader } from "../_components/ui/page-header";
import { StatusBadge } from "../_components/ui/status-badge";
import { Tabs } from "../_components/ui/tabs";
import { orderStatusTone, paymentStatusTone } from "./order-tones";

export const metadata: Metadata = {
  title: "Orders | BeaulaKrafts Admin",
  description: "Review and manage BeaulaKrafts orders.",
  robots: {
    index: false,
    follow: false,
  },
};

// Quick views; each is one of the filters below.
const VIEWS = [
  { label: "All", href: "/admin/orders", fulfilment: null, reconciliation: false },
  { label: "To pack", href: "/admin/orders?fulfilment=paid", fulfilment: "paid", reconciliation: false },
  { label: "Unpaid", href: "/admin/orders?fulfilment=pending_payment", fulfilment: "pending_payment", reconciliation: false },
  { label: "Shipped", href: "/admin/orders?fulfilment=shipped", fulfilment: "shipped", reconciliation: false },
  { label: "Needs review", href: "/admin/orders?reconciliation=1", fulfilment: null, reconciliation: true },
] as const;

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const search = await searchParams;
  const filters = parseOrderFilters(search);
  const reconciliationOnly = search.reconciliation === "1";
  let data;
  try {
    data = await getOrderList(filters, reconciliationOnly);
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }

  const pageCount = Math.max(1, Math.ceil(data.total / ORDERS_PAGE_SIZE));
  const pageHref = (page: number) => {
    const params = new URLSearchParams();
    if (filters.query) params.set("q", filters.query);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (filters.payment) params.set("payment", filters.payment);
    if (filters.fulfilment) params.set("fulfilment", filters.fulfilment);
    if (reconciliationOnly) params.set("reconciliation", "1");
    params.set("page", String(page));
    return `/admin/orders?${params.toString()}`;
  };
  const otherFilters = Boolean(filters.query || filters.from || filters.to || filters.payment);
  const anyFilter = otherFilters || Boolean(filters.fulfilment) || reconciliationOnly;

  return (
    <AdminShell>
      <PageHeader
        description="Review orders, payments and fulfilment progress."
        title="Orders"
      />

      <Tabs
        items={VIEWS.map((view) => ({
          label: view.label,
          href: view.href,
          current: !otherFilters &&
            (filters.fulfilment ?? null) === view.fulfilment &&
            reconciliationOnly === view.reconciliation,
        }))}
        label="Order views"
      />

      <Card title="Filters">
        <div className="order-filters">
        <form className="category-form" method="get">
          <div className="category-form-field category-form-wide">
            <label htmlFor="order-search">Search</label>
            <input
              defaultValue={filters.query}
              id="order-search"
              name="q"
              placeholder="Order number, name, email or phone"
            />
          </div>
          <div className="category-form-field">
            <label htmlFor="order-from">From date</label>
            <input defaultValue={filters.from ?? ""} id="order-from" name="from" type="date" />
          </div>
          <div className="category-form-field">
            <label htmlFor="order-to">To date</label>
            <input defaultValue={filters.to ?? ""} id="order-to" name="to" type="date" />
          </div>
          <div className="category-form-field">
            <label htmlFor="order-payment">Payment status</label>
            <select defaultValue={filters.payment ?? ""} id="order-payment" name="payment">
              <option value="">All payment statuses</option>
              {PAYMENT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {PAYMENT_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </div>
          <div className="category-form-field">
            <label htmlFor="order-fulfilment">Fulfilment status</label>
            <select defaultValue={filters.fulfilment ?? ""} id="order-fulfilment" name="fulfilment">
              <option value="">All fulfilment statuses</option>
              {ORDER_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {ORDER_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </div>
          <div className="category-form-actions category-form-wide">
            <label>
              <input type="checkbox" name="reconciliation" value="1" defaultChecked={reconciliationOnly} />
              {" "}Payment reconciliation needed
            </label>
            <button className="ui-button" type="submit">
              Apply filters
            </button>
            <Link className="ui-button" href="/admin/orders">
              Clear
            </Link>
          </div>
        </form>
        </div>
      </Card>

      <Card title={reconciliationOnly ? "Payment reconciliation queue" : "Order list"}>
        <DataTable
          columns={[
            {
              key: "order",
              header: "Order",
              cell: (order) => <Link href={`/admin/orders/${order.id}`}>{order.orderNumber}</Link>,
            },
            {
              key: "customer",
              header: "Customer",
              cell: (order) => (
                <>
                  {order.customerName}
                  <small>{order.customerEmail}</small>
                </>
              ),
            },
            {
              key: "date",
              header: "Date",
              nowrap: true,
              cell: (order) =>
                new Date(order.placedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }),
            },
            { key: "items", header: "Items", align: "end", cell: (order) => order.itemCount },
            { key: "total", header: "Total", align: "end", cell: (order) => formatAdminMoney(order.totalAmount) },
            {
              key: "payment",
              header: "Payment",
              cell: (order) => (
                <>
                  <StatusBadge tone={paymentStatusTone(order.paymentStatus)}>
                    {PAYMENT_STATUS_LABELS[order.paymentStatus] ?? order.paymentStatus}
                  </StatusBadge>
                  {order.paymentNeedsReconciliation && (
                    <small>{order.reconciliationReason ?? "Reconciliation needed"}</small>
                  )}
                </>
              ),
            },
            {
              key: "fulfilment",
              header: "Fulfilment",
              cell: (order) => (
                <StatusBadge tone={orderStatusTone(order.fulfilmentStatus)}>
                  {ORDER_STATUS_LABELS[order.fulfilmentStatus] ?? order.fulfilmentStatus}
                </StatusBadge>
              ),
            },
          ]}
          empty={
            <EmptyState
              action={anyFilter ? { href: "/admin/orders", label: "Clear filters" } : undefined}
              title="No orders found"
            >
              {data.total === 0 && !anyFilter
                ? "Orders will appear here once customers place them."
                : "Try changing or clearing the filters."}
            </EmptyState>
          }
          label="Orders"
          rowKey={(order) => order.id}
          rows={data.orders}
        />
        {pageCount > 1 && (
          <nav aria-label="Pagination" className="ui-pagination">
            {filters.page > 1 && (
              <Link className="ui-button" href={pageHref(filters.page - 1)}>
                Previous
              </Link>
            )}
            <span>
              Page {filters.page} of {pageCount} · {data.total} orders
            </span>
            {filters.page < pageCount && (
              <Link className="ui-button" href={pageHref(filters.page + 1)}>
                Next
              </Link>
            )}
          </nav>
        )}
      </Card>
    </AdminShell>
  );
}
