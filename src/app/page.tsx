import type { Metadata } from "next";
import { Fragment, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { Announcement } from "../components/announcement";
import { Footer } from "../components/footer";
import { Header } from "../components/header";
import { shopClosedPage } from "@/components/shop-closed";
import { Hero } from "../components/hero";
import { CollectionCard } from "../components/collection-card";
import { ProductCard } from "../components/product-card";
import { ChristmasGifting } from "../components/christmas-gifting";
import { ChristmasHero } from "../components/christmas-hero";
import { JsonLd } from "../components/json-ld";
import { HeadingStar } from "../components/season-art";
import { HomeFaq } from "../components/home-faq";
import { UspStrip } from "../components/usp-strip";
import { withCategoryPhotos } from "@/lib/category-photos";
import type { HomepageSectionId } from "@/lib/content-validation";
import {
  getCategoryCovers,
  getPublicCategories,
  getPublicProducts,
} from "@/lib/public-catalog";
import { getHomepageContent, getHomepageHeroImageUrl, getSeason, getStoreSettings } from "@/lib/public-content";
import { ORDER_EMAIL, phoneLink } from "@/lib/order-contact";
import { CHRISTMAS_GIFTS_PATH } from "@/lib/season";
import { pageMetadata, siteJsonLd } from "@/lib/seo";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

export const metadata: Metadata = pageMetadata({
  title: "BeaulaKrafts | Handmade Candles & Thoughtful Gifts",
  description:
    "Discover handmade soy candles, scented creations and thoughtful gifting from BeaulaKrafts.",
  path: "/",
});

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function Home() {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const [products, categories, content, season, covers] = await Promise.all([
    getPublicProducts(),
    getPublicCategories(),
    getHomepageContent(),
    getSeason(),
    getCategoryCovers(),
  ]);

  // Featured selections that are no longer public are skipped.
  const pick = <T extends { id: string }>(items: T[], ids: string[]) =>
    ids.flatMap((id) => items.find((item) => item.id === id) ?? []);
  // The home page shows real photos only: anything without one waits for its photo.
  const photographed = products.flatMap((product) => {
    const image = product.images.find((item) => item.url !== null)?.url;
    return image ? [{ id: product.id, product, image }] : [];
  });
  const categoryCards = withCategoryPhotos(categories, photographed, covers);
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
  // The hero shows the photo chosen in Website Content, or else the first
  // bestseller's photo. Phones get their own photo when one is chosen.
  const [chosenHeroUrl, chosenMobileUrl, { store, storefront }] = await Promise.all([
    getHomepageHeroImageUrl(content.hero.imageId),
    getHomepageHeroImageUrl(content.hero.mobileImageId),
    getStoreSettings(),
  ]);
  const mainPhoto = chosenHeroUrl
    ? { url: chosenHeroUrl, alt: content.hero.imageAlt }
    : featuredProducts[0]
      ? { url: featuredProducts[0].image, alt: featuredProducts[0].product.name }
      : null;
  const heroPhoto = mainPhoto && chosenMobileUrl
    ? { ...mainPhoto, alt: content.hero.imageAlt, mobileUrl: chosenMobileUrl }
    : mainPhoto;

  const christmas = season?.christmas;
  const giftsHref = season?.hasGifts ? CHRISTMAS_GIFTS_PATH : "/shop";
  // Text only unless a photo is chosen in Themes.
  const heroImage = season?.heroImageUrl
    ? { url: season.heroImageUrl, alt: season.christmas.hero.imageAlt }
    : null;
  const productWords = christmas
    ? { ...christmas.products, eyebrow: christmas.products.label }
    : content.bestsellers;

  const sections: Record<HomepageSectionId, ReactNode> = {
    collections: !showCollections ? null : (
      <section className="section collection-section" id="collections">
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
      <section className="section bestsellers-section" id="bestsellers">
        <div className="section-heading">
          {christmas && <HeadingStar />}
          <p className="eyebrow">{productWords.eyebrow}</p>
          <h2>{productWords.heading}</h2>
          <p className="section-intro">{productWords.intro}</p>
        </div>
        <div className="product-grid">
          {featuredProducts.map(({ product }, index) => (
            <ProductCard eager={index < 4} key={product.id} product={product} />
          ))}
        </div>
      </section>
    ),
    instagram: studioProducts.length < 3 ? null : (
      <section className="section instagram-section" id="instagram">
        <div className="section-heading">
          <p className="eyebrow">From the BeaulaKrafts studio</p>
          <h2>A closer look</h2>
        </div>
        <div className="studio-grid" aria-label="Product photos">
          {studioProducts.map(({ product, image }) => (
            <Link className="studio-tile" href={`/product/${product.slug}`} key={product.id}>
              <Image
                src={image}
                alt={`${product.name} by BeaulaKrafts`}
                fill
                sizes="(max-width: 600px) 80vw, 30vw"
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
      <JsonLd
        data={siteJsonLd({
          // The same details and links the footer shows.
          email: store.email || ORDER_EMAIL,
          phone: phoneLink(store.phone).href.replace(/^tel:/, ""),
          sameAs: [storefront.instagramUrl || "https://instagram.com/beaulakrafts", storefront.facebookUrl],
        })}
      />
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
      <Header menu={await getStorefrontMenu(categories)} />
      <main className="home-page">
        {season && !season.christmas.hero.visible ? (
          // The page still needs a main heading for screen readers and search.
          <h1 className="sr-only">BeaulaKrafts</h1>
        ) : season ? (
          <ChristmasHero
            content={season.christmas}
            image={heroImage}
            shopHref={giftsHref}
            today={season.today}
          />
        ) : (
          <Hero
            content={content.hero}
            ctaHref={heroPhoto ? "/shop" : showCollections ? "#collections" : "/shop"}
            image={heroPhoto}
          />
        )}
        {christmas?.gifting.visible && (
          <ChristmasGifting content={christmas.gifting} shopHref={giftsHref} />
        )}
        {content.sectionOrder.map((id) => (
          <Fragment key={id}>{content[id].visible && sections[id]}</Fragment>
        ))}
        {content.usp.visible && <UspStrip items={content.usp.items} />}
        {content.faq.visible && content.faq.items.length > 0 && <HomeFaq content={content.faq} />}
      </main>
      <Footer categories={categories} />
    </>
  );
}
