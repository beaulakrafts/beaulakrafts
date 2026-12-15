import type { Metadata } from "next";
import { Header } from "@/components/header";
import { Announcement } from "@/components/announcement";
import { CategoryNav } from "@/components/category-nav";
import { Footer } from "@/components/footer";
import { ProductCard } from "@/components/product-card";
import {
  getPublicCategories,
  getPublicProducts,
} from "@/lib/public-catalog";

export const metadata: Metadata = {
  title: "Shop | BeaulaKrafts",
  description: "Browse BeaulaKrafts handmade candles and gifts.",
};

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function ShopPage() {
  const [products, categories] = await Promise.all([
    getPublicProducts(),
    getPublicCategories(),
  ]);

  return (
    <>
      <Announcement />
      <Header categories={categories} />
      <main className="catalogue-page">
        <header className="catalogue-heading">
          <p className="eyebrow">The collection</p>
          <h1>Shop BeaulaKrafts</h1>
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
            <h2>No products available</h2>
            <p>There are currently no published products to show.</p>
          </div>
        )}
      </main>
      <Footer categories={categories} />
    </>
  );
}
