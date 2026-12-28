import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { shopClosedPage } from "@/components/shop-closed";
import { Announcement } from "@/components/announcement";
import { ProductBrowser } from "@/components/product-browser";
import {
  getPublicCategories,
  getPublicCategoryProducts,
} from "@/lib/public-catalog";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbJsonLd, pageMetadata, pageTitle, shorten } from "@/lib/seo";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

// The page and its metadata use the same category, so read it once per request.
const getCategory = cache(getPublicCategoryProducts);

type CategoryPageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({
  params,
}: CategoryPageProps): Promise<Metadata> {
  const { slug } = await params;
  const data = await getCategory(slug);
  if (!data) return {};
  const { name, slug: address, description } = data.category;
  // A short description from the admin is used as it is; this wording covers the rest.
  const fallback = `Shop ${name} from BeaulaKrafts, handmade in Hyderabad and delivered across India.`;
  return pageMetadata({
    title: pageTitle(name),
    description: shorten(description ? `${description.replace(/[.\s]+$/, "")}. ${fallback}` : fallback),
    path: `/category/${address}`,
  });
}

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function CategoryPage({ params }: CategoryPageProps) {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const { slug } = await params;
  const [data, categories] = await Promise.all([
    getCategory(slug),
    getPublicCategories(),
  ]);
  if (!data) notFound();

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Shop", path: "/shop" },
          { name: data.category.name, path: `/category/${data.category.slug}` },
        ])}
      />
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <main className="catalogue-page">
        <header className="catalogue-heading">
          <p className="eyebrow">The collection</p>
          <h1>{data.category.name}</h1>
          {data.category.description && data.products.length > 0 && (
            <p className="catalogue-intro">{data.category.description}</p>
          )}
        </header>


        {data.products.length > 0 ? (
          <ProductBrowser products={data.products} />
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
