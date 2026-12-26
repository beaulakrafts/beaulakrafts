import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getEnquiryDetail } from "@/lib/enquiry-catalog";
import { ENQUIRY_STATUS_LABELS } from "@/lib/enquiry-validation";
import { AdminShell } from "../../_components/admin-shell";
import { Card } from "../../_components/ui/card";
import { DataTable } from "../../_components/ui/data-table";
import { PageHeader } from "../../_components/ui/page-header";
import { StatusBadge } from "../../_components/ui/status-badge";
import { enquiryStatusTone } from "../enquiry-tones";
import { EnquiryStatusForm } from "./enquiry-status-form";

export const metadata: Metadata = {
  title: "Enquiry | BeaulaKrafts Admin",
  robots: {
    index: false,
    follow: false,
  },
};

function formatDate(value: string) {
  return new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

export default async function EnquiryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  let enquiry;
  try {
    enquiry = await getEnquiryDetail(id);
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }
  if (!enquiry) notFound();

  const open = enquiry.allowedStatuses.length > 0;

  return (
    <AdminShell>
      <PageHeader
        action={open ? { href: "#enquiry-status", label: "Update status" } : undefined}
        back={{ href: "/admin/enquiries", label: "Bulk enquiries" }}
        description={`Submitted ${formatDate(enquiry.submittedAt)}`}
        title={enquiry.name}
      >
        <p className="ui-badge-row">
          <StatusBadge tone={enquiryStatusTone(enquiry.status)}>
            {ENQUIRY_STATUS_LABELS[enquiry.status] ?? enquiry.status}
          </StatusBadge>
        </p>
      </PageHeader>

      <Card id="enquiry-customer" title="Customer">
        <p>
          {enquiry.email} · {enquiry.phone ?? "No phone provided"}
          {enquiry.company ? ` · ${enquiry.company}` : ""}
        </p>
      </Card>

      <Card id="enquiry-message" title="Message">
        <p className="ui-prewrap">{enquiry.message || "No message provided."}</p>
      </Card>

      <Card id="enquiry-items" title="Requested products">
        {enquiry.items.length === 0 ? (
          <p className="ui-muted">No specific products were requested.</p>
        ) : (
          <DataTable
            columns={[
              { key: "product", header: "Product", cell: (item) => item.productName },
              { key: "quantity", header: "Quantity", align: "end", cell: (item) => item.quantity ?? "—" },
              { key: "note", header: "Note", cell: (item) => item.message ?? "—" },
            ]}
            label="Requested products"
            rowKey={(item) => item.id}
            rows={enquiry.items}
          />
        )}
      </Card>

      <EnquiryStatusForm
        allowedStatuses={enquiry.allowedStatuses}
        currentStatus={enquiry.status}
        enquiryId={enquiry.id}
      />
    </AdminShell>
  );
}
