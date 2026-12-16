import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/header";
import { shopClosedPage } from "@/components/shop-closed";
import { Announcement } from "@/components/announcement";
import { CategoryNav } from "@/components/category-nav";
import { Footer } from "@/components/footer";
import { ProductCard } from "@/components/product-card";
import {
  getPublicCategories,
  getPublicProducts,
} from "@/lib/public-catalog";

import { ORDER_PHONE_DISPLAY, whatsAppOrderUrl } from "@/lib/order-contact";
import { normalizeSearchQuery, searchProducts } from "@/lib/product-search";

export const metadata: Metadata = {
  title: "Shop | BeaulaKrafts",
  description: "Browse BeaulaKrafts handmade candles and gifts.",
};

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function ShopPage({ searchParams }: PageProps<"/shop">) {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const [allProducts, categories, { q }] = await Promise.all([
    getPublicProducts(),
    getPublicCategories(),
    searchParams,
  ]);
  const query = normalizeSearchQuery(q);
  const products = searchProducts(allProducts, query);

  return (
    <>
      <Announcement />
      <Header categories={categories} />
      <main className="catalogue-page">
        <header className="catalogue-heading">
          <p className="eyebrow">{query ? "Search results" : "The collection"}</p>
          <h1>{query ? `“${query}”` : "Shop BeaulaKrafts"}</h1>
          {query ? (
            <p className="search-summary">
              {products.length === 1 ? "1 product" : `${products.length} products`} found.{" "}
              <Link href="/shop" prefetch>View all products</Link>
            </p>
          ) : null}
        </header>

        <CategoryNav categories={categories} />

        {products.length > 0 ? (
          <div className="catalogue-grid">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        ) : (
          <div className="catalogue-empty">
            <h2>{query ? "Nothing matched your search" : "No products available"}</h2>
            {query ? (
              <p>
                Try a shorter word, or{" "}
                <a href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">ask us on WhatsApp</a>
                {" "}at {ORDER_PHONE_DISPLAY}.
              </p>
            ) : (
              <p>There are currently no published products to show.</p>
            )}
          </div>
        )}
      </main>
      <Footer categories={categories} />
    </>
  );
}
