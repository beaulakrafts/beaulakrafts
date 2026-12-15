import Link from "next/link";
import type { PublicCategory } from "@/lib/public-catalog";

// Category chips for the shop and category pages; the current one is marked.
export function CategoryNav({
  categories,
  activeSlug,
}: {
  categories: PublicCategory[];
  activeSlug?: string;
}) {
  if (categories.length === 0) return null;
  return (
    <nav aria-label="Product categories" className="catalogue-categories">
      <Link aria-current={activeSlug ? undefined : "page"} href="/shop" prefetch>
        All
      </Link>
      {categories.map((category) => (
        <Link
          aria-current={category.slug === activeSlug ? "page" : undefined}
          href={`/category/${category.slug}`}
          key={category.id}
          prefetch
        >
          {category.name}
        </Link>
      ))}
    </nav>
  );
}
