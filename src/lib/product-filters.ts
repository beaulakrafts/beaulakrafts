import type { PublicProduct } from "@/lib/public-catalog";

export const SORT_OPTIONS = [
  { value: "featured", label: "Featured" },
  { value: "price-low", label: "Price: low to high" },
  { value: "price-high", label: "Price: high to low" },
  { value: "name", label: "Name: A to Z" },
] as const;

type SortValue = (typeof SORT_OPTIONS)[number]["value"];

// Each range includes its lower price and stops just below its upper price.
const PRICE_RANGES = [
  { value: "under-250", label: "Under ₹250", min: 0, max: 250 },
  { value: "250-500", label: "₹250 to ₹499", min: 250, max: 500 },
  { value: "500-1000", label: "₹500 to ₹999", min: 500, max: 1000 },
  { value: "1000-up", label: "₹1,000 and above", min: 1000, max: Infinity },
];

export type ProductFilters = {
  sort: SortValue;
  price: string;
  fragrance: string;
  inStockOnly: boolean;
};
type FilterableProduct = Pick<PublicProduct, "name" | "price" | "fragrances" | "inStock">;

const inRange = (price: string, range: (typeof PRICE_RANGES)[number]) =>
  Number(price) >= range.min && Number(price) < range.max;

// A filter is only worth showing when it can narrow the list.
export function filterOptions(products: FilterableProduct[]) {
  const narrows = (matches: (product: FilterableProduct) => boolean) =>
    products.some(matches) && !products.every(matches);
  const fragrances = [...new Set(products.flatMap((product) => product.fragrances))].sort(
    (a, b) => a.localeCompare(b, "en-IN"),
  );
  return {
    prices: PRICE_RANGES.filter((range) => narrows(({ price }) => inRange(price, range))),
    fragrances: fragrances.filter((name) =>
      narrows((product) => product.fragrances.includes(name)),
    ),
    inStock: narrows((product) => product.inStock),
  };
}

// Choices come from the web address, so anything unrecognised is ignored.
export function readFilters(
  params: { get(name: string): string | null },
  options: ReturnType<typeof filterOptions>,
): ProductFilters {
  const sort = params.get("sort");
  const price = params.get("price") ?? "";
  const fragrance = params.get("fragrance") ?? "";
  return {
    sort: SORT_OPTIONS.find((option) => option.value === sort)?.value ?? "featured",
    price: options.prices.some((range) => range.value === price) ? price : "",
    fragrance: options.fragrances.includes(fragrance) ? fragrance : "",
    inStockOnly: options.inStock && params.get("stock") === "in",
  };
}

// Products arrive in the order the owner chose, so that order is left as it is.
export function applyFilters<T extends FilterableProduct>(
  products: T[],
  { sort, price, fragrance, inStockOnly }: ProductFilters,
): T[] {
  const range = PRICE_RANGES.find((item) => item.value === price);
  const matches = products.filter(
    (product) =>
      (!range || inRange(product.price, range)) &&
      (!fragrance || product.fragrances.includes(fragrance)) &&
      (!inStockOnly || product.inStock),
  );
  if (sort === "price-low") matches.sort((a, b) => Number(a.price) - Number(b.price));
  if (sort === "price-high") matches.sort((a, b) => Number(b.price) - Number(a.price));
  if (sort === "name") matches.sort((a, b) => a.name.localeCompare(b.name, "en-IN"));
  return matches;
}
