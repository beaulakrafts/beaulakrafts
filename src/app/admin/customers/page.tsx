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
import { Card } from "../_components/ui/card";
import { DataTable } from "../_components/ui/data-table";
import { EmptyState } from "../_components/ui/empty-state";
import { PageHeader } from "../_components/ui/page-header";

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

  const sortLink = (sort: (typeof CUSTOMER_SORTS)[number]) => (
    <Link className="ui-sort-link" href={sortHref(sort)}>
      {CUSTOMER_SORT_LABELS[sort]}
      {arrow(sort)}
    </Link>
  );
  const date = (value: string) =>
    new Date(value).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });

  return (
    <AdminShell>
      <PageHeader
        description="Customers are built from their orders. This list is read-only."
        title="Customers"
      />

      <Card id="customer-search-card" title="Search">
        <form className="category-form customer-search-form" method="get">
          <input name="sort" type="hidden" value={filters.sort} />
          <input name="dir" type="hidden" value={filters.direction} />
          <div className="category-form-field category-form-wide">
            <label htmlFor="customer-search">Name, email or phone</label>
            <input
              defaultValue={filters.query}
              id="customer-search"
              name="q"
              placeholder="Name, email or phone"
              type="search"
            />
          </div>
          <div className="category-form-actions category-form-wide">
            <button className="ui-button" type="submit">
              Search
            </button>
            {filters.query && (
              <Link className="ui-button" href="/admin/customers">
                Clear
              </Link>
            )}
          </div>
        </form>
      </Card>

      <Card id="customer-list" title="All customers">
        {data.customers.length > 1 && (
          <nav aria-label="Sort customers" className="ui-sort-bar">
            <span>Sort by</span>
            {CUSTOMER_SORTS.map((sort) => (
              <span key={sort}>{sortLink(sort)}</span>
            ))}
          </nav>
        )}
        <DataTable
          columns={[
            {
              key: "name",
              header: CUSTOMER_SORT_LABELS.name,
              headerContent: sortLink("name"),
              cell: (customer) => (
                <Link
                  href={`/admin/customers/${encodeURIComponent(customer.email)}`}
                >
                  {customer.name}
                </Link>
              ),
            },
            { key: "email", header: "Email", cell: (customer) => customer.email },
            { key: "phone", header: "Phone", nowrap: true, cell: (customer) => customer.phone },
            ...CUSTOMER_SORTS.filter((sort) => sort !== "name").map((sort) => ({
              key: sort,
              header: CUSTOMER_SORT_LABELS[sort],
              headerContent: sortLink(sort),
              align: sort === "last_order" ? ("start" as const) : ("end" as const),
              nowrap: true,
              cell: (customer: (typeof data.customers)[number]) =>
                sort === "orders"
                  ? customer.totalOrders
                  : sort === "spend"
                    ? formatMoney(customer.totalSpend)
                    : date(customer.lastOrderAt),
            })),
          ]}
          empty={
            <EmptyState
              action={filters.query ? { href: "/admin/customers", label: "Clear search" } : undefined}
              title="No customers found"
            >
              {filters.query
                ? "Try a different search."
                : "Customers will appear here once orders are placed."}
            </EmptyState>
          }
          label="Customers"
          rowKey={(customer) => customer.email}
          rows={data.customers}
        />
        {pageCount > 1 && (
          <nav aria-label="Pagination" className="ui-pagination">
            {filters.page > 1 && (
              <Link className="ui-button" href={href({ page: String(filters.page - 1) })}>
                Previous
              </Link>
            )}
            <span>
              Page {filters.page} of {pageCount} · {data.total} customers
            </span>
            {filters.page < pageCount && (
              <Link className="ui-button" href={href({ page: String(filters.page + 1) })}>
                Next
              </Link>
            )}
          </nav>
        )}
      </Card>
    </AdminShell>
  );
}
