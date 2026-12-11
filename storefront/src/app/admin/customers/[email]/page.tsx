import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getCustomerDetail } from "@/lib/customer-catalog";
import { ORDER_STATUS_LABELS } from "@/lib/order-validation";
import { AdminShell } from "../../_components/admin-shell";

export const metadata: Metadata = {
  title: "Customer | BeaulaKrafts Admin",
  robots: {
    index: false,
    follow: false,
  },
};

function formatMoney(amount: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(amount));
}

export default async function CustomerDetailPage({
  params,
}: {
  params: Promise<{ email: string }>;
}) {
  const { email } = await params;
  let customer;
  try {
    customer = await getCustomerDetail(decodeURIComponent(email));
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    if (error instanceof URIError) {
      notFound();
    }
    throw error;
  }
  if (!customer) notFound();

  return (
    <AdminShell>
      <div className="fragrance-management category-management">
        <header className="product-page-header">
          <div>
            <p className="admin-eyebrow">
              <Link href="/admin/customers">← Customers</Link>
            </p>
            <h1>{customer.name}</h1>
            <p>
              {customer.email} · {customer.phone} · {customer.totalOrders} orders ·{" "}
              {formatMoney(customer.totalSpend)} spent
            </p>
          </div>
        </header>

        <section className="fragrance-list-panel" aria-label="Addresses">
          <h2>Addresses</h2>
          {customer.addresses.length === 0 ? (
            <p>No addresses recorded.</p>
          ) : (
            customer.addresses.map((address, index) => (
              <p key={`${address.type}-${index}`}>
                <strong>{address.type === "shipping" ? "Shipping" : "Billing"}:</strong>{" "}
                {address.recipientName}, {address.lines.join(", ")} · {address.phone}
              </p>
            ))
          )}
        </section>

        <section className="fragrance-list-panel" aria-label="Order history">
          <h2>Order history</h2>
          <div className="fragrance-table-wrap">
            <table className="fragrance-table">
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Date</th>
                  <th scope="col">Status</th>
                  <th scope="col">Total</th>
                </tr>
              </thead>
              <tbody>
                {customer.orders.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <Link href={`/admin/orders/${order.id}`}>{order.orderNumber}</Link>
                    </td>
                    <td>
                      {new Date(order.placedAt).toLocaleDateString("en-IN", {
                        timeZone: "Asia/Kolkata",
                      })}
                    </td>
                    <td>{ORDER_STATUS_LABELS[order.status] ?? order.status}</td>
                    <td>{formatMoney(order.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AdminShell>
  );
}
