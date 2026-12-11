export const CUSTOMER_SORTS = ["name", "orders", "spend", "last_order"] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];
export type SortDirection = "asc" | "desc";

export const CUSTOMER_SORT_LABELS: Record<CustomerSort, string> = {
  name: "Name",
  orders: "Total orders",
  spend: "Total spend",
  last_order: "Last order",
};

export const CUSTOMERS_PAGE_SIZE = 25;

// Spend only counts orders whose payment has been received.
export const SPEND_STATUSES = [
  "paid",
  "processing",
  "partially_shipped",
  "shipped",
  "delivered",
  "partially_refunded",
] as const;

export type CustomerFilters = {
  query: string;
  sort: CustomerSort;
  direction: SortDirection;
  page: number;
};

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export function parseCustomerFilters(
  params: Record<string, string | string[] | undefined>,
): CustomerFilters {
  const sort = single(params.sort) ?? "";
  const direction = single(params.dir);
  const page = Number.parseInt(single(params.page) ?? "1", 10);
  const validSort = (CUSTOMER_SORTS as readonly string[]).includes(sort)
    ? (sort as CustomerSort)
    : "last_order";
  return {
    query: (single(params.q) ?? "").trim().slice(0, 100),
    sort: validSort,
    direction:
      direction === "asc" || direction === "desc"
        ? direction
        : validSort === "name"
          ? "asc"
          : "desc",
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
  };
}

export function normaliseCustomerEmail(value: string) {
  const email = value.trim().toLowerCase();
  return email.length > 0 && email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email)
    ? email
    : null;
}

export function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
