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

export const metadata: Metadata = {
  title: "Orders | BeaulaKrafts Admin",
  description: "Review and manage BeaulaKrafts orders.",
  robots: {
    index: false,
    follow: false,
  },
};

// Green is done, blue needs you, yellow is waiting, grey is closed.
const STATUS_TONES: Record<string, string> = {
  delivered: "status-done",
  shipped: "status-done",
  paid: "status-todo",
  processing: "status-todo",
  partially_shipped: "status-todo",
  manual_payment_review: "status-problem",
  payment_failed: "status-problem",
  expired_payment: "status-closed",
  cancelled: "status-closed",
  refunded: "status-closed",
};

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

  return (
    <AdminShell>
      <div className="fragrance-management category-management">
        <header className="product-page-header">
          <div>
            <p className="admin-eyebrow">Sales</p>
            <h1>Orders</h1>
            <p>Review orders, payments and fulfilment progress.</p>
            <Link href="/admin/orders?reconciliation=1">Payment reconciliation queue</Link>
          </div>
        </header>

        <section className="fragrance-add-panel order-filters" aria-label="Filter orders">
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
              <button className="product-button product-button-primary" type="submit">
                Apply filters
              </button>
              <Link className="fragrance-action-button" href="/admin/orders">
                Clear
              </Link>
            </div>
          </form>
        </section>

        <section className="fragrance-list-panel" aria-label="Order list">
          {reconciliationOnly && <h2>Payment reconciliation queue</h2>}
          {data.orders.length === 0 ? (
            <div className="fragrance-empty">
              <h2>No orders found</h2>
              <p>
                {data.total === 0 &&
                !filters.query &&
                !filters.from &&
                !filters.to &&
                !filters.payment &&
                !filters.fulfilment
                  ? "Orders will appear here once customers place them."
                  : "Try changing or clearing the filters."}
              </p>
            </div>
          ) : (
            <div className="fragrance-table-wrap">
              <table className="fragrance-table">
                <thead>
                  <tr>
                    <th scope="col">Order</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Date</th>
                    <th scope="col">Items</th>
                    <th scope="col">Total</th>
                    <th scope="col">Payment</th>
                    <th scope="col">Fulfilment</th>
                  </tr>
                </thead>
                <tbody>
                  {data.orders.map((order) => (
                    <tr key={order.id}>
                      <td>
                        <Link href={`/admin/orders/${order.id}`}>{order.orderNumber}</Link>
                      </td>
                      <td>
                        {order.customerName}
                        <br />
                        <small>{order.customerEmail}</small>
                      </td>
                      <td>
                        {new Date(order.placedAt).toLocaleDateString("en-IN", {
                          timeZone: "Asia/Kolkata",
                        })}
                      </td>
                      <td>{order.itemCount}</td>
                      <td>{formatAdminMoney(order.totalAmount)}</td>
                      <td>{PAYMENT_STATUS_LABELS[order.paymentStatus] ?? order.paymentStatus}
                        {order.paymentNeedsReconciliation && <><br /><small>{order.reconciliationReason ?? "Reconciliation needed"}</small></>}
                      </td>
                      <td>
                        <span className={`fragrance-status ${STATUS_TONES[order.fulfilmentStatus] ?? "status-waiting"}`}>
                          {ORDER_STATUS_LABELS[order.fulfilmentStatus] ?? order.fulfilmentStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pageCount > 1 && (
            <nav aria-label="Pagination" className="category-form-actions">
              {filters.page > 1 && (
                <Link className="fragrance-action-button" href={pageHref(filters.page - 1)}>
                  Previous
                </Link>
              )}
              <span>
                Page {filters.page} of {pageCount} · {data.total} orders
              </span>
              {filters.page < pageCount && (
                <Link className="fragrance-action-button" href={pageHref(filters.page + 1)}>
                  Next
                </Link>
              )}
            </nav>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
