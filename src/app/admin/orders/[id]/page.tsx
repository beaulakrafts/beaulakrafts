import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { formatAdminMoney } from "@/lib/admin-money";
import { getOrderDetail } from "@/lib/order-catalog";
import {
  ORDER_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
} from "@/lib/order-validation";
import { AdminShell } from "../../_components/admin-shell";
import { Card } from "../../_components/ui/card";
import { DataTable } from "../../_components/ui/data-table";
import { EmptyState } from "../../_components/ui/empty-state";
import { PageHeader } from "../../_components/ui/page-header";
import { StatusBadge } from "../../_components/ui/status-badge";
import { orderStatusTone, paymentStatusTone } from "../order-tones";
import { nextStep } from "./next-step";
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
  const step = nextStep(order);

  return (
    <AdminShell>
      <PageHeader
        action={step}
        back={{ href: "/admin/orders", label: "Orders" }}
        description={`Placed ${formatDate(order.placedAt)}`}
        title={`Order ${order.orderNumber}`}
      >
        <p className="ui-badge-row">
          <StatusBadge tone={orderStatusTone(order.status)}>
            {ORDER_STATUS_LABELS[order.status] ?? order.status}
          </StatusBadge>
          <StatusBadge tone={paymentStatusTone(order.paymentStatus)}>
            Payment: {PAYMENT_STATUS_LABELS[order.paymentStatus] ?? order.paymentStatus}
          </StatusBadge>
        </p>
      </PageHeader>

      <Card id="customer" title="Customer">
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
      </Card>

      <Card id="items" title="Items">
        <DataTable
          columns={[
            { key: "product", header: "Product", cell: (item) => item.name },
            { key: "sku", header: "SKU", cell: (item) => item.sku },
            { key: "qty", header: "Qty", align: "end", cell: (item) => `${item.quantity} ${item.unit}` },
            { key: "unit", header: "Unit price", align: "end", cell: (item) => formatAdminMoney(item.unitPrice) },
            { key: "line", header: "Line total", align: "end", cell: (item) => formatAdminMoney(item.lineTotal) },
          ]}
          empty={<EmptyState title="No items recorded" />}
          label="Items in this order"
          rowKey={(item) => item.id}
          rows={order.items}
        />
        <dl className="ui-totals">
          <div>
            <dt>Subtotal</dt>
            <dd>{formatAdminMoney(order.itemsSubtotal)}</dd>
          </div>
          <div>
            <dt>Shipping</dt>
            <dd>{formatAdminMoney(order.shippingAmount)}</dd>
          </div>
          <div className="ui-totals-total">
            <dt>Total</dt>
            <dd>{formatAdminMoney(order.totalAmount)}</dd>
          </div>
        </dl>
      </Card>

      <Card id="payments" title="Payments">
        {order.payments.length === 0 ? (
          <p>No payment attempts recorded.</p>
        ) : (
          <ul className="ui-list">
            {order.payments.map((payment) => (
              <li key={payment.id}>
                <StatusBadge tone={paymentStatusTone(payment.status)}>
                  {PAYMENT_STATUS_LABELS[payment.status] ?? payment.status}
                </StatusBadge>{" "}
                {formatAdminMoney(payment.amount)} · {formatDate(payment.createdAt)}
                {payment.failureDescription ? ` · ${payment.failureDescription}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card id="shipments" title="Shipments">
        {order.shipments.length === 0 ? (
          <p>No shipments recorded.</p>
        ) : (
          <ul className="ui-list">
            {order.shipments.map((shipment) => (
              <li key={shipment.id}>
                {shipment.carrier}
                {shipment.trackingNumber ? ` · ${shipment.trackingNumber}` : ""} ·{" "}
                {shipment.status}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <FulfilmentPanel mainStep={step?.href ?? null} order={order} />

      <OrderStatusForm
        allowedStatuses={order.allowedStatuses}
        currentStatus={order.status}
        main={step?.href === "#order-status"}
        orderId={order.id}
      />

      <Card id="history" title="Status history">
        <DataTable
          columns={[
            { key: "date", header: "Date", nowrap: true, cell: (entry) => formatDate(entry.changedAt) },
            {
              key: "change",
              header: "Change",
              cell: (entry) => (
                <>
                  {entry.previousStatus
                    ? `${ORDER_STATUS_LABELS[entry.previousStatus] ?? entry.previousStatus} → `
                    : ""}
                  {ORDER_STATUS_LABELS[entry.newStatus] ?? entry.newStatus}
                </>
              ),
            },
            { key: "source", header: "Source", cell: (entry) => entry.source },
            { key: "by", header: "By", cell: (entry) => entry.changedBy ?? "—" },
            { key: "reason", header: "Reason", cell: (entry) => entry.reason ?? "—" },
          ]}
          empty={<EmptyState title="No status changes recorded" />}
          label="Status history"
          rowKey={(entry) => entry.id}
          rows={order.history}
        />
      </Card>
    </AdminShell>
  );
}
