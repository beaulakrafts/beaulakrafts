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
      <div className="fragrance-management category-management">
        <header className="product-page-header">
          <div>
            <p className="admin-eyebrow">Sales</p>
            <h1>Bulk enquiries</h1>
            <p>Review enquiries submitted by customers and track follow-up.</p>
          </div>
        </header>

        <section className="fragrance-add-panel" aria-label="Filter enquiries">
          <form className="category-form" method="get">
            <div className="category-form-field category-form-wide">
              <label htmlFor="enquiry-search">Search</label>
              <input
                defaultValue={filters.query}
                id="enquiry-search"
                name="q"
                placeholder="Name, email, phone or company"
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
              <button className="product-button product-button-primary" type="submit">
                Apply filters
              </button>
              <Link className="fragrance-action-button" href="/admin/enquiries">
                Clear
              </Link>
            </div>
          </form>
        </section>

        <section className="fragrance-list-panel" aria-label="Enquiry list">
          {data.enquiries.length === 0 ? (
            <div className="fragrance-empty">
              <h2>No enquiries found</h2>
              <p>
                {filtered
                  ? "Try changing or clearing the filters."
                  : "Bulk enquiries will appear here once customers submit them."}
              </p>
            </div>
          ) : (
            <div className="fragrance-table-wrap">
              <table className="fragrance-table">
                <thead>
                  <tr>
                    <th scope="col">Customer</th>
                    <th scope="col">Contact</th>
                    <th scope="col">Products</th>
                    <th scope="col">Quantity</th>
                    <th scope="col">Submitted</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.enquiries.map((enquiry) => (
                    <tr key={enquiry.id}>
                      <td>
                        <Link href={`/admin/enquiries/${enquiry.id}`}>{enquiry.name}</Link>
                        {enquiry.company && (
                          <>
                            <br />
                            <small>{enquiry.company}</small>
                          </>
                        )}
                      </td>
                      <td>
                        {enquiry.email}
                        <br />
                        <small>{enquiry.phone ?? "—"}</small>
                      </td>
                      <td>{enquiry.itemCount}</td>
                      <td>{enquiry.totalQuantity || "—"}</td>
                      <td>
                        {new Date(enquiry.submittedAt).toLocaleDateString("en-IN", {
                          timeZone: "Asia/Kolkata",
                        })}
                      </td>
                      <td>
                        <span className="fragrance-status fragrance-status-active">
                          {ENQUIRY_STATUS_LABELS[enquiry.status] ?? enquiry.status}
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
                Page {filters.page} of {pageCount} · {data.total} enquiries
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
