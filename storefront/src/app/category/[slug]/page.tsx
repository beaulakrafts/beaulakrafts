import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Announcement } from "@/components/announcement";
import { CategoryNav } from "@/components/category-nav";
import { ProductCard } from "@/components/product-card";
import {
  getPublicCategories,
  getPublicCategoryProducts,
} from "@/lib/public-catalog";

type CategoryPageProps = {
  params: Promise<{ slug: string }>;
};

function formatPrice(price: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(price));
}

export async function generateMetadata({
  params,
}: CategoryPageProps): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPublicCategoryProducts(slug);
  if (!data) return {};
  return {
    title: `${data.category.name} | BeaulaKrafts`,
    description: `Browse BeaulaKrafts ${data.category.name} products.`,
  };
}

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function CategoryPage({ params }: CategoryPageProps) {
  const { slug } = await params;
  const [data, categories] = await Promise.all([
    getPublicCategoryProducts(slug),
    getPublicCategories(),
  ]);
  if (!data) notFound();

  return (
    <>
      <Announcement />
      <Header categories={categories} />
      <main className="catalogue-page">
        <header className="catalogue-heading">
          <p className="eyebrow">The collection</p>
          <h1 className="serif">{data.category.name}</h1>
        </header>

        <CategoryNav activeSlug={data.category.slug} categories={categories} />

        {data.products.length > 0 ? (
          <div className="catalogue-grid">
            {data.products.map((product) => (
              <ProductCard
                alt={product.name}
                href={`/product/${product.slug}`}
                image={product.images.find((image) =>
                  image.url !== null,
                )?.url}
                key={product.id}
                category={product.category.name}
                name={product.name}
                price={formatPrice(product.price)}
                unavailable={!product.inStock}
              />
            ))}
          </div>
        ) : (
          <div className="catalogue-empty">
            <h2>No products available</h2>
            <p>This category does not have any published products yet.</p>
          </div>
        )}
      </main>
      <Footer categories={categories} />
    </>
  );
}
