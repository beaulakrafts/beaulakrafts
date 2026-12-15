import type { PublicProduct } from "@/lib/public-catalog";

const MAX_QUERY_LENGTH = 80;

export function normalizeSearchQuery(value: string | string[] | undefined): string {
  const text = Array.isArray(value) ? value[0] : value;
  return (text ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_QUERY_LENGTH);
}

type SearchableProduct = Pick<PublicProduct, "name" | "description" | "fragrances"> & {
  category: { name: string };
};

// Every word must appear somewhere in the product, so "jar lavender" narrows
// the results. A plural also matches its singular ("candles" finds "candle").
export function searchProducts<T extends SearchableProduct>(
  products: T[],
  query: string,
): T[] {
  const words = query.toLocaleLowerCase("en-IN").split(" ").filter(Boolean);
  if (words.length === 0) return products;
  return products.filter((product) => {
    const text = [
      product.name,
      product.category.name,
      product.description,
      ...product.fragrances,
    ]
      .join(" ")
      .toLocaleLowerCase("en-IN");
    return words.every(
      (word) =>
        text.includes(word) ||
        (word.length > 3 && word.endsWith("s") && text.includes(word.slice(0, -1))),
    );
  });
}
