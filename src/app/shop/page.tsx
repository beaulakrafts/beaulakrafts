import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/header";
import { shopClosedPage } from "@/components/shop-closed";
import { Announcement } from "@/components/announcement";
import { CategoryNav } from "@/components/category-nav";
import { Footer } from "@/components/footer";
import { ProductBrowser } from "@/components/product-browser";
import {
  getPublicCategories,
  getPublicProducts,
} from "@/lib/public-catalog";

import { ORDER_PHONE_DISPLAY, whatsAppOrderUrl } from "@/lib/order-contact";
import { pageMetadata } from "@/lib/seo";
import { normalizeSearchQuery, searchProducts } from "@/lib/product-search";

export const metadata: Metadata = pageMetadata({
  title: "Shop Handmade Soy Candles & Wax Sachets | BeaulaKrafts",
  description: "Browse every handmade soy candle, wax sachet and gift from BeaulaKrafts. Made in Hyderabad and delivered across India.",
  path: "/shop",
});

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
          <ProductBrowser products={products} />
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
