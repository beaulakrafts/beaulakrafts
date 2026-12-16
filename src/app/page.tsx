import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Announcement } from "../components/announcement";
import { Footer } from "../components/footer";
import { Header } from "../components/header";
import { shopClosedPage } from "@/components/shop-closed";
import { Hero } from "../components/hero";
import { CollectionCard } from "../components/collection-card";
import { ProductCard } from "../components/product-card";
import type { HomepageSectionId } from "@/lib/content-validation";
import {
  getPublicCategories,
  getPublicProducts,
} from "@/lib/public-catalog";
import { getHomepageContent } from "@/lib/public-content";

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function Home() {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const [products, categories, content] = await Promise.all([
    getPublicProducts(),
    getPublicCategories(),
    getHomepageContent(),
  ]);

  // Featured selections that are no longer public are skipped.
  const pick = <T extends { id: string }>(items: T[], ids: string[]) =>
    ids.flatMap((id) => items.find((item) => item.id === id) ?? []);
  // The home page shows real photos only: anything without one waits for its photo.
  const photographed = products.flatMap((product) => {
    const image = product.images.find((item) => item.url !== null)?.url;
    return image ? [{ id: product.id, product, image }] : [];
  });
  const categoryCards = categories.flatMap((category) => {
    const image = photographed.find(
      ({ product }) => product.category.id === category.id,
    )?.image;
    return image ? [{ ...category, image }] : [];
  });
  const featuredCategories = content.collections.categoryIds.length
    ? pick(categoryCards, content.collections.categoryIds)
    : categoryCards.slice(0, 4);
  // One category on its own is not a choice, so the section waits for a second.
  const showCollections =
    content.collections.visible && featuredCategories.length > 1;
  const featuredProducts = content.bestsellers.productIds.length
    ? pick(photographed, content.bestsellers.productIds)
    : photographed.slice(0, 8);
  const studioProducts = photographed.slice(0, 3);
  const heroProduct = featuredProducts[0] ?? photographed[0];
  // The story never repeats the photo at the top of the page.
  const storyProduct = photographed.find(({ id }) => id !== heroProduct?.id);

  const sections: Record<HomepageSectionId, ReactNode> = {
    collections: !showCollections ? null : (
      <section className="section collection-section" id="collections" key="collections">
        <div className="section-heading">
          <p className="eyebrow">{content.collections.eyebrow}</p>
          <h2>{content.collections.heading}</h2>
          <p className="section-intro">{content.collections.intro}</p>
        </div>
        <div className="collection-grid">
          {featuredCategories.map((category) => (
            <CollectionCard
              alt={category.name}
              href={`/category/${category.slug}`}
              image={category.image}
              key={category.id}
              title={category.name}
            />
          ))}
        </div>
      </section>
    ),
    bestsellers: featuredProducts.length === 0 ? null : (
      <section className="section bestsellers-section" id="bestsellers" key="bestsellers">
        <div className="section-heading">
          <p className="eyebrow">{content.bestsellers.eyebrow}</p>
          <h2>{content.bestsellers.heading}</h2>
          <p className="section-intro">{content.bestsellers.intro}</p>
        </div>
        <div className="product-grid">
          {featuredProducts.map(({ product }) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      </section>
    ),
    story: (
      <section
        className={storyProduct ? "story-section" : "story-section story-section-plain"}
        id="story"
        key="story"
      >
        {storyProduct && (
          <div className="story-image-wrap">
            <Image
              src={storyProduct.image}
              alt={storyProduct.product.name}
              fill
              sizes="(max-width: 760px) 100vw, 50vw"
              unoptimized
            />
          </div>
        )}
        <div className="story-copy">
          <p className="eyebrow">A little about us</p>
          <h2>Created to be remembered.</h2>
          <p>
            BeaulaKrafts is a handmade candle and gifting brand, creating
            warm, thoughtful pieces for the everyday and the occasions you
            hold close.
          </p>
          <p>
            Each creation begins with a love for making the ordinary feel a
            little more personal.
          </p>
          <Link className="text-link" href="/shop">
            Shop the collection <span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>
    ),
    instagram: studioProducts.length < 3 ? null : (
      <section className="section instagram-section" id="instagram" key="instagram">
        <div className="section-heading">
          <p className="eyebrow">From the BeaulaKrafts studio</p>
          <h2>A closer look</h2>
        </div>
        <div className="studio-grid" aria-label="Product photos">
          {studioProducts.map(({ product, image }) => (
            <Link className="studio-tile" href={`/product/${product.slug}`} key={product.id}>
              <Image
                src={image}
                alt=""
                fill
                sizes="(max-width: 600px) 80vw, 30vw"
                unoptimized
              />
              <span>{product.name}</span>
            </Link>
          ))}
        </div>
      </section>
    ),
  };

  const { promoBanner } = content;

  return (
    <>
      <Announcement />
      {promoBanner.visible && promoBanner.text && (
        <div className="announcement">
          <p>
            {promoBanner.text}
            {promoBanner.ctaText && promoBanner.ctaHref && (
              <>
                {" "}
                <Link href={promoBanner.ctaHref}>{promoBanner.ctaText}</Link>
              </>
            )}
          </p>
        </div>
      )}
      <Header categories={categories} />
      <main>
        <Hero
          content={content.hero}
          ctaHref={showCollections ? "#collections" : "/shop"}
          photo={
            heroProduct && {
              href: `/product/${heroProduct.product.slug}`,
              name: heroProduct.product.name,
              url: heroProduct.image,
            }
          }
        />
        {content.sectionOrder.map((id) =>
          content[id].visible ? sections[id] : null,
        )}
      </main>
      <Footer categories={categories} />
    </>
  );
}
