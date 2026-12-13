import type { Metadata } from "next";
import Link from "next/link";
import { Header } from "@/components/header";
import { Announcement } from "@/components/announcement";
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

function formatPrice(price: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(price));
}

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
          <h1 className="serif">Shop BeaulaKrafts</h1>
        </header>

        {categories.length > 0 ? (
          <nav aria-label="Product categories" className="catalogue-categories">
            {categories.map((category) => (
              <Link
                href={`/category/${category.slug}`}
                key={category.id}
              >
                {category.name}
              </Link>
            ))}
          </nav>
        ) : null}

        {products.length > 0 ? (
          <div className="catalogue-grid">
            {products.map((product) => (
              <ProductCard
                alt={product.name}
                href={`/product/${product.slug}`}
                image={product.images.find((image) =>
                  image.url !== null,
                )?.url}
                key={product.id}
                name={product.name}
                price={formatPrice(product.price)}
                unavailable={!product.inStock}
              />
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
