import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminAuthorizationError } from "@/lib/admin-auth";
import { getCustomerList } from "@/lib/customer-catalog";
import {
  CUSTOMERS_PAGE_SIZE,
  CUSTOMER_SORTS,
  CUSTOMER_SORT_LABELS,
  parseCustomerFilters,
} from "@/lib/customer-validation";
import { AdminShell } from "../_components/admin-shell";

export const metadata: Metadata = {
  title: "Customers | BeaulaKrafts Admin",
  description: "Review BeaulaKrafts customers.",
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

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = parseCustomerFilters(await searchParams);
  let data;
  try {
    data = await getCustomerList(filters);
  } catch (error) {
    if (error instanceof AdminAuthorizationError) {
      notFound();
    }
    throw error;
  }

  const pageCount = Math.max(1, Math.ceil(data.total / CUSTOMERS_PAGE_SIZE));
  const href = (overrides: Record<string, string>) => {
    const params = new URLSearchParams();
    if (filters.query) params.set("q", filters.query);
    params.set("sort", filters.sort);
    params.set("dir", filters.direction);
    for (const [key, value] of Object.entries(overrides)) params.set(key, value);
    return `/admin/customers?${params.toString()}`;
  };
  const sortHref = (sort: string) =>
    href({
      sort,
      dir: filters.sort === sort && filters.direction === "desc" ? "asc" : "desc",
      page: "1",
    });
  const arrow = (sort: string) =>
    filters.sort === sort ? (filters.direction === "asc" ? " ↑" : " ↓") : "";

  return (
    <AdminShell>
      <div className="fragrance-management category-management">
        <header className="product-page-header">
          <div>
            <p className="admin-eyebrow">Sales</p>
            <h1>Customers</h1>
            <p>
              Customers are built from their orders. This list is read-only.
            </p>
          </div>
        </header>

        <section className="fragrance-add-panel" aria-label="Search customers">
          <form className="category-form" method="get">
            <input name="sort" type="hidden" value={filters.sort} />
            <input name="dir" type="hidden" value={filters.direction} />
            <div className="category-form-field category-form-wide">
              <label htmlFor="customer-search">Search</label>
              <input
                defaultValue={filters.query}
                id="customer-search"
                name="q"
                placeholder="Name, email or phone"
              />
            </div>
            <div className="category-form-actions category-form-wide">
              <button className="product-button product-button-primary" type="submit">
                Search
              </button>
              <Link className="fragrance-action-button" href="/admin/customers">
                Clear
              </Link>
            </div>
          </form>
        </section>

        <section className="fragrance-list-panel" aria-label="Customer list">
          {data.customers.length === 0 ? (
            <div className="fragrance-empty">
              <h2>No customers found</h2>
              <p>
                {filters.query
                  ? "Try a different search."
                  : "Customers will appear here once orders are placed."}
              </p>
            </div>
          ) : (
            <div className="fragrance-table-wrap">
              <table className="fragrance-table">
                <thead>
                  <tr>
                    <th scope="col">
                      <Link href={sortHref("name")}>
                        {CUSTOMER_SORT_LABELS.name}
                        {arrow("name")}
                      </Link>
                    </th>
                    <th scope="col">Email</th>
                    <th scope="col">Phone</th>
                    {CUSTOMER_SORTS.filter((sort) => sort !== "name").map((sort) => (
                      <th key={sort} scope="col">
                        <Link href={sortHref(sort)}>
                          {CUSTOMER_SORT_LABELS[sort]}
                          {arrow(sort)}
                        </Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.customers.map((customer) => (
                    <tr key={customer.email}>
                      <td>
                        <Link href={`/admin/customers/${encodeURIComponent(customer.email)}`}>
                          {customer.name}
                        </Link>
                      </td>
                      <td>{customer.email}</td>
                      <td>{customer.phone}</td>
                      <td>{customer.totalOrders}</td>
                      <td>{formatMoney(customer.totalSpend)}</td>
                      <td>
                        {new Date(customer.lastOrderAt).toLocaleDateString("en-IN", {
                          timeZone: "Asia/Kolkata",
                        })}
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
                <Link
                  className="fragrance-action-button"
                  href={href({ page: String(filters.page - 1) })}
                >
                  Previous
                </Link>
              )}
              <span>
                Page {filters.page} of {pageCount} · {data.total} customers
              </span>
              {filters.page < pageCount && (
                <Link
                  className="fragrance-action-button"
                  href={href({ page: String(filters.page + 1) })}
                >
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
