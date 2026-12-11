import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getEnquiryDetail } from "@/lib/enquiry-catalog";
import { ENQUIRY_STATUS_LABELS } from "@/lib/enquiry-validation";
import { AdminShell } from "../../_components/admin-shell";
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

  return (
    <AdminShell>
      <div className="fragrance-management category-management">
        <header className="product-page-header">
          <div>
            <p className="admin-eyebrow">
              <Link href="/admin/enquiries">← Bulk enquiries</Link>
            </p>
            <h1>{enquiry.name}</h1>
            <p>
              Submitted {formatDate(enquiry.submittedAt)} ·{" "}
              {ENQUIRY_STATUS_LABELS[enquiry.status] ?? enquiry.status}
            </p>
          </div>
        </header>

        <section className="fragrance-list-panel" aria-label="Customer">
          <h2>Customer</h2>
          <p>
            {enquiry.email} · {enquiry.phone ?? "No phone provided"}
            {enquiry.company ? ` · ${enquiry.company}` : ""}
          </p>
          <h2>Message</h2>
          <p>{enquiry.message || "No message provided."}</p>
        </section>

        <section className="fragrance-list-panel" aria-label="Requested products">
          <h2>Requested products</h2>
          {enquiry.items.length === 0 ? (
            <p>No specific products were requested.</p>
          ) : (
            <div className="fragrance-table-wrap">
              <table className="fragrance-table">
                <thead>
                  <tr>
                    <th scope="col">Product</th>
                    <th scope="col">Quantity</th>
                    <th scope="col">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {enquiry.items.map((item) => (
                    <tr key={item.id}>
                      <td>{item.productName}</td>
                      <td>{item.quantity ?? "—"}</td>
                      <td>{item.message ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <EnquiryStatusForm
          allowedStatuses={enquiry.allowedStatuses}
          currentStatus={enquiry.status}
          enquiryId={enquiry.id}
        />
      </div>
    </AdminShell>
  );
}
