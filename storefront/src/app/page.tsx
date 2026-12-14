import type { ReactNode } from "react";
import Image from "next/image";
import { ProductArt } from "@/components/product-art";
import Link from "next/link";
import { Announcement } from "../components/announcement";
import { Footer } from "../components/footer";
import { Header } from "../components/header";
import { Hero } from "../components/hero";
import { CollectionCard } from "../components/collection-card";
import { ProductCard } from "../components/product-card";
import type { HomepageSectionId } from "@/lib/content-validation";
import {
  getPublicCategories,
  getPublicProducts,
} from "@/lib/public-catalog";
import { getHomepageContent } from "@/lib/public-content";

function formatPrice(price: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(price));
}

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function Home() {
  const [products, categories, content] = await Promise.all([
    getPublicProducts(),
    getPublicCategories(),
    getHomepageContent(),
  ]);

  // Featured selections that are no longer public are skipped.
  const pick = <T extends { id: string }>(items: T[], ids: string[]) =>
    ids.flatMap((id) => items.find((item) => item.id === id) ?? []);
  const featuredCategories = content.collections.categoryIds.length
    ? pick(categories, content.collections.categoryIds)
    : categories.slice(0, 4);
  const featuredProducts = content.bestsellers.productIds.length
    ? pick(products, content.bestsellers.productIds)
    : products.slice(0, 8);
  const studioProducts = products.slice(0, 3);

  const sections: Record<HomepageSectionId, ReactNode> = {
    collections: (
      <section className="section collection-section" id="collections" key="collections">
        <div className="section-heading">
          <p className="eyebrow">{content.collections.eyebrow}</p>
          <h2 className="serif">{content.collections.heading}</h2>
          <p className="section-intro">{content.collections.intro}</p>
        </div>
        <div className="collection-grid">
          {featuredCategories.map((category) => {
            const categoryProduct = products.find(
              (product) => product.category.id === category.id,
            );
            const image = categoryProduct?.images.find(
              (productImage) => productImage.url !== null,
            )?.url;
            return (
              <CollectionCard
                alt={category.name}
                description="Explore this collection"
                href={`/category/${category.slug}`}
                image={image}
                key={category.id}
                title={category.name}
              />
            );
          })}
        </div>
      </section>
    ),
    bestsellers: (
      <section className="section bestsellers-section" id="bestsellers" key="bestsellers">
        <div className="section-heading section-heading-row">
          <div>
            <p className="eyebrow">{content.bestsellers.eyebrow}</p>
            <h2 className="serif">{content.bestsellers.heading}</h2>
          </div>
          <p className="section-intro">{content.bestsellers.intro}</p>
        </div>
        {featuredProducts.length > 0 ? (
          <div className="product-grid">
            {featuredProducts.map((product) => (
              <ProductCard
                alt={product.name}
                href={`/product/${product.slug}`}
                image={product.images.find((image) => image.url !== null)?.url}
                key={product.id}
                category={product.category.name}
                name={product.name}
                price={formatPrice(product.price)}
                unavailable={!product.inStock}
              />
            ))}
          </div>
        ) : (
          <p className="development-note">
            There are currently no published products available.
          </p>
        )}
      </section>
    ),
    story: (
      <section className="story-section" id="story" key="story">
        <div className="story-image-wrap">
          <Image
            src="/images/giftset.svg"
            alt="Illustration of handmade candle gifts"
            fill
            sizes="(max-width: 760px) 100vw, 50vw"
          />
          <span className="image-caption">A little care in every detail</span>
        </div>
        <div className="story-copy">
          <p className="eyebrow">A little about us</p>
          <h2 className="serif">Made with care. Created to be remembered.</h2>
          <p>
            BeaulaKrafts is a handmade candle and gifting brand, creating
            warm, thoughtful pieces for the everyday and the occasions you
            hold close.
          </p>
          <p>
            Each creation begins with care and a love for making the ordinary
            feel a little more personal.
          </p>
          <Link className="text-link" href="#story">
            Our story <span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>
    ),
    gifting: (
      <section className="gifting-section" id="gifting" key="gifting">
        <div className="gifting-inner">
          <p className="eyebrow">{content.gifting.eyebrow}</p>
          <h2 className="serif">{content.gifting.heading}</h2>
          <p className="gifting-intro">{content.gifting.intro}</p>
          <ul className="gifting-list">
            <li>Personalised gifting</li>
            <li>Return favours</li>
            <li>Corporate gifting</li>
            <li>Custom hampers</li>
          </ul>
          <Link className="button button-light" href="#contact">
            {content.gifting.ctaText}
          </Link>
        </div>
        <div className="gifting-art">
          <Image
            src="/images/giftset.svg"
            alt="Illustration of candles arranged as a gift set"
            fill
            sizes="(max-width: 760px) 90vw, 40vw"
          />
        </div>
      </section>
    ),
    instagram: (
      <section className="section instagram-section" id="instagram" key="instagram">
        <div className="section-heading">
          <p className="eyebrow">From the BeaulaKrafts studio</p>
          <h2 className="serif">A little more, soon.</h2>
          <p className="section-intro">
            This space is reserved for real studio moments. Photography and
            Instagram updates are coming soon.
          </p>
        </div>
        <div className="studio-grid" aria-label="Illustrated product previews">
          {studioProducts.map((product) => {
            const image = product.images.find(
              (productImage) => productImage.url !== null,
            )?.url;
            return (
              <div className="studio-tile" key={product.id}>
                {image ? (
                  <Image
                    src={image}
                    alt={product.name}
                    fill
                    sizes="(max-width: 600px) 80vw, 30vw"
                    unoptimized
                  />
                ) : (
                  <ProductArt caption={false} hint={`${product.category.name} ${product.name}`} sizes="(max-width: 600px) 80vw, 30vw" />
                )}
                <span>{product.name}</span>
              </div>
            );
          })}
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
        <Hero content={content.hero} />
        {content.sectionOrder.map((id) =>
          content[id].visible ? sections[id] : null,
        )}
      </main>
      <Footer categories={categories} />
    </>
  );
}
