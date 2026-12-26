import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Announcement } from "@/components/announcement";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { ProductBrowser } from "@/components/product-browser";
import { shopClosedPage } from "@/components/shop-closed";
import { getPublicCategories, getPublicProducts } from "@/lib/public-catalog";
import { getSeason } from "@/lib/public-content";
import { CHRISTMAS_GIFTS_PATH, CHRISTMAS_TAG } from "@/lib/season";
import { pageMetadata } from "@/lib/seo";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

export const metadata: Metadata = pageMetadata({
  title: "Christmas gifts | BeaulaKrafts",
  description: "Hand-poured soy wax Christmas gifts from BeaulaKrafts, made in Hyderabad.",
  path: CHRISTMAS_GIFTS_PATH,
});

// Reads the live catalogue and today's date, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function ChristmasGiftsPage() {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const [season, allProducts, categories] = await Promise.all([
    getSeason(),
    getPublicProducts(),
    getPublicCategories(),
  ]);
  const products = allProducts.filter(({ tags }) => tags?.includes(CHRISTMAS_TAG));
  // Links shared during the season still lead somewhere useful afterwards.
  if (!season || products.length === 0) redirect("/shop");
  const { hero, pageTitle, products: words } = season.christmas;

  return (
    <>
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <main className="catalogue-page">
        <header className="catalogue-heading">
          <p className="eyebrow">{hero.label}</p>
          <h1>{pageTitle}</h1>
          <p className="catalogue-intro">{words.intro}</p>
        </header>
        <ProductBrowser products={products} />
      </main>
      <Footer categories={categories} />
    </>
  );
}
