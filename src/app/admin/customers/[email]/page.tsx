import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { formatAdminMoney } from "@/lib/admin-money";
import { getCustomerDetail } from "@/lib/customer-catalog";
import { ORDER_STATUS_LABELS } from "@/lib/order-validation";
import { AdminShell } from "../../_components/admin-shell";
import { Card } from "../../_components/ui/card";
import { DataTable } from "../../_components/ui/data-table";
import { PageHeader } from "../../_components/ui/page-header";
import { StatusBadge } from "../../_components/ui/status-badge";
import { orderStatusTone } from "../../orders/order-tones";

export const metadata: Metadata = {
  title: "Customer | BeaulaKrafts Admin",
  robots: {
    index: false,
    follow: false,
  },
};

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
      <PageHeader
        back={{ href: "/admin/customers", label: "Customers" }}
        description={
          <>
            {customer.email} · {customer.phone} · {customer.totalOrders} orders ·{" "}
            {formatAdminMoney(customer.totalSpend)} spent
          </>
        }
        title={customer.name}
      />

      <Card id="customer-addresses" title="Addresses">
        {customer.addresses.length === 0 ? (
          <p className="ui-muted">No addresses recorded.</p>
        ) : (
          <ul className="ui-list">
            {customer.addresses.map((address, index) => (
              <li key={`${address.type}-${index}`}>
                <strong>{address.type === "shipping" ? "Shipping" : "Billing"}:</strong>{" "}
                {address.recipientName}, {address.lines.join(", ")} · {address.phone}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card id="customer-orders" title="Order history">
        <DataTable
          columns={[
            {
              key: "order",
              header: "Order",
              nowrap: true,
              cell: (order) => (
                <Link href={`/admin/orders/${order.id}`}>
                  {order.orderNumber}
                </Link>
              ),
            },
            {
              key: "date",
              header: "Date",
              nowrap: true,
              cell: (order) =>
                new Date(order.placedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }),
            },
            {
              key: "status",
              header: "Status",
              cell: (order) => (
                <StatusBadge tone={orderStatusTone(order.status)}>
                  {ORDER_STATUS_LABELS[order.status] ?? order.status}
                </StatusBadge>
              ),
            },
            {
              key: "total",
              header: "Total",
              align: "end",
              nowrap: true,
              cell: (order) => formatAdminMoney(order.total),
            },
          ]}
          label="Order history"
          rowKey={(order) => order.id}
          rows={customer.orders}
        />
      </Card>
    </AdminShell>
  );
}
