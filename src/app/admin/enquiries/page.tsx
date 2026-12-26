import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getEnquiryList } from "@/lib/enquiry-catalog";
import {
  ENQUIRIES_PAGE_SIZE,
  ENQUIRY_STATUSES,
  ENQUIRY_STATUS_LABELS,
  parseEnquiryFilters,
} from "@/lib/enquiry-validation";
import { AdminShell } from "../_components/admin-shell";
import { Card } from "../_components/ui/card";
import { DataTable } from "../_components/ui/data-table";
import { EmptyState } from "../_components/ui/empty-state";
import { PageHeader } from "../_components/ui/page-header";
import { StatusBadge } from "../_components/ui/status-badge";
import { enquiryStatusTone } from "./enquiry-tones";

export const metadata: Metadata = {
  title: "Bulk Enquiries | BeaulaKrafts Admin",
  description: "Review bulk enquiries submitted to BeaulaKrafts.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function EnquiriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = parseEnquiryFilters(await searchParams);
  let data;
  try {
    data = await getEnquiryList(filters);
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }

  const pageCount = Math.max(1, Math.ceil(data.total / ENQUIRIES_PAGE_SIZE));
  const pageHref = (page: number) => {
    const params = new URLSearchParams();
    if (filters.query) params.set("q", filters.query);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (filters.status) params.set("status", filters.status);
    params.set("page", String(page));
    return `/admin/enquiries?${params.toString()}`;
  };
  const filtered = Boolean(
    filters.query || filters.from || filters.to || filters.status,
  );

  return (
    <AdminShell>
      <PageHeader
        description="Review enquiries submitted by customers and track follow-up."
        title="Bulk enquiries"
      />

      <Card id="enquiry-filters" title="Filters">
        <form className="category-form" method="get">
          <div className="category-form-field category-form-wide">
            <label htmlFor="enquiry-search">Search</label>
            <input
              defaultValue={filters.query}
              id="enquiry-search"
              name="q"
              placeholder="Name, email, phone or company"
              type="search"
            />
          </div>
          <div className="category-form-field">
            <label htmlFor="enquiry-from">From date</label>
            <input defaultValue={filters.from ?? ""} id="enquiry-from" name="from" type="date" />
          </div>
          <div className="category-form-field">
            <label htmlFor="enquiry-to">To date</label>
            <input defaultValue={filters.to ?? ""} id="enquiry-to" name="to" type="date" />
          </div>
          <div className="category-form-field">
            <label htmlFor="enquiry-status">Status</label>
            <select defaultValue={filters.status ?? ""} id="enquiry-status" name="status">
              <option value="">All statuses</option>
              {ENQUIRY_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {ENQUIRY_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </div>
          <div className="category-form-actions category-form-wide">
            <button className="ui-button" type="submit">
              Apply filters
            </button>
            {filtered && (
              <Link className="ui-button" href="/admin/enquiries">
                Clear
              </Link>
            )}
          </div>
        </form>
      </Card>

      <Card id="enquiry-list" title="All enquiries">
        <DataTable
          columns={[
            {
              key: "customer",
              header: "Customer",
              cell: (enquiry) => (
                <>
                  <Link href={`/admin/enquiries/${enquiry.id}`}>{enquiry.name}</Link>
                  {enquiry.company && <small className="ui-cell-note">{enquiry.company}</small>}
                </>
              ),
            },
            {
              key: "contact",
              header: "Contact",
              cell: (enquiry) => (
                <>
                  {enquiry.email}
                  <small className="ui-cell-note">{enquiry.phone ?? "—"}</small>
                </>
              ),
            },
            { key: "products", header: "Products", align: "end", cell: (enquiry) => enquiry.itemCount },
            { key: "quantity", header: "Quantity", align: "end", cell: (enquiry) => enquiry.totalQuantity || "—" },
            {
              key: "submitted",
              header: "Submitted",
              nowrap: true,
              cell: (enquiry) =>
                new Date(enquiry.submittedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }),
            },
            {
              key: "status",
              header: "Status",
              cell: (enquiry) => (
                <StatusBadge tone={enquiryStatusTone(enquiry.status)}>
                  {ENQUIRY_STATUS_LABELS[enquiry.status] ?? enquiry.status}
                </StatusBadge>
              ),
            },
          ]}
          empty={
            <EmptyState
              action={filtered ? { href: "/admin/enquiries", label: "Clear filters" } : undefined}
              title="No enquiries found"
            >
              {filtered
                ? "Try changing or clearing the filters."
                : "Bulk enquiries will appear here once customers submit them."}
            </EmptyState>
          }
          label="Bulk enquiries"
          rowKey={(enquiry) => enquiry.id}
          rows={data.enquiries}
        />
        {pageCount > 1 && (
          <nav aria-label="Pagination" className="ui-pagination">
            {filters.page > 1 && (
              <Link className="ui-button" href={pageHref(filters.page - 1)}>
                Previous
              </Link>
            )}
            <span>
              Page {filters.page} of {pageCount} · {data.total} enquiries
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
