import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { formatAdminMoney } from "@/lib/admin-money";
import { getOrderDetail } from "@/lib/order-catalog";
import {
  ORDER_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
} from "@/lib/order-validation";
import { AdminShell } from "../../_components/admin-shell";
import { FulfilmentPanel } from "./fulfilment-panel";
import { OrderStatusForm } from "./order-status-form";

export const metadata: Metadata = {
  title: "Order | BeaulaKrafts Admin",
  robots: {
    index: false,
    follow: false,
  },
};

function formatDate(value: string) {
  return new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  let order;
  try {
    order = await getOrderDetail(id);
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }
  if (!order) notFound();

  return (
    <AdminShell>
      <div className="fragrance-management category-management order-detail">
        <header className="product-page-header">
          <div>
            <p className="admin-eyebrow">
              <Link href="/admin/orders">← Orders</Link>
            </p>
            <h1>Order {order.orderNumber}</h1>
            <p>
              Placed {formatDate(order.placedAt)} ·{" "}
              {ORDER_STATUS_LABELS[order.status] ?? order.status} · Payment:{" "}
              {PAYMENT_STATUS_LABELS[order.paymentStatus] ?? order.paymentStatus}
            </p>
          </div>
        </header>

        <section className="fragrance-list-panel" aria-label="Customer">
          <h2>Customer</h2>
          <p>
            {order.customerName} · {order.customerEmail} · {order.customerPhone}
          </p>
          {order.addresses.map((address) => (
            <p key={address.type}>
              <strong>{address.type === "shipping" ? "Shipping" : "Billing"}:</strong>{" "}
              {address.recipientName}, {address.lines.join(", ")} · {address.phone}
            </p>
          ))}
          <p>
            <strong>Agreed to terms and privacy policy:</strong>{" "}
            {order.policyAcceptedAt
              ? `version ${order.policyVersion}, ${formatDate(order.policyAcceptedAt)}`
              : "not recorded (older order)"}
          </p>
        </section>

        <section className="fragrance-list-panel" aria-label="Items">
          <h2>Items</h2>
          <div className="fragrance-table-wrap">
            <table className="fragrance-table">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">SKU</th>
                  <th scope="col">Qty</th>
                  <th scope="col">Unit price</th>
                  <th scope="col">Line total</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.name}</td>
                    <td>{item.sku}</td>
                    <td>
                      {item.quantity} {item.unit}
                    </td>
                    <td>{formatAdminMoney(item.unitPrice)}</td>
                    <td>{formatAdminMoney(item.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Subtotal {formatAdminMoney(order.itemsSubtotal)} · Shipping{" "}
            {formatAdminMoney(order.shippingAmount)} ·{" "}
            <strong>Total {formatAdminMoney(order.totalAmount)}</strong>
          </p>
        </section>

        <section className="fragrance-list-panel" aria-label="Payments and shipments">
          <h2>Payments</h2>
          {order.payments.length === 0 ? (
            <p>No payment attempts recorded.</p>
          ) : (
            <ul>
              {order.payments.map((payment) => (
                <li key={payment.id}>
                  {PAYMENT_STATUS_LABELS[payment.status] ?? payment.status} ·{" "}
                  {formatAdminMoney(payment.amount)} · {formatDate(payment.createdAt)}
                  {payment.failureDescription ? ` · ${payment.failureDescription}` : ""}
                </li>
              ))}
            </ul>
          )}
          <h2>Shipments</h2>
          {order.shipments.length === 0 ? (
            <p>No shipments recorded.</p>
          ) : (
            <ul>
              {order.shipments.map((shipment) => (
                <li key={shipment.id}>
                  {shipment.carrier}
                  {shipment.trackingNumber ? ` · ${shipment.trackingNumber}` : ""} ·{" "}
                  {shipment.status}
                </li>
              ))}
            </ul>
          )}
        </section>

        <FulfilmentPanel order={order} />

        <OrderStatusForm
          allowedStatuses={order.allowedStatuses}
          currentStatus={order.status}
          orderId={order.id}
        />

        <section className="fragrance-list-panel" aria-label="Status history">
          <h2>Status history</h2>
          {order.history.length === 0 ? (
            <p>No status changes recorded.</p>
          ) : (
            <div className="fragrance-table-wrap">
              <table className="fragrance-table">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Change</th>
                    <th scope="col">Source</th>
                    <th scope="col">By</th>
                    <th scope="col">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {order.history.map((entry) => (
                    <tr key={entry.id}>
                      <td>{formatDate(entry.changedAt)}</td>
                      <td>
                        {entry.previousStatus
                          ? `${ORDER_STATUS_LABELS[entry.previousStatus] ?? entry.previousStatus} → `
                          : ""}
                        {ORDER_STATUS_LABELS[entry.newStatus] ?? entry.newStatus}
                      </td>
                      <td>{entry.source}</td>
                      <td>{entry.changedBy ?? "—"}</td>
                      <td>{entry.reason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
