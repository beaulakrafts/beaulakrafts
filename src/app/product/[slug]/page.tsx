import type { Metadata } from "next";
import { ProductArt } from "@/components/product-art";
import { ORDER_PHONE_DISPLAY, ORDER_PHONE_HREF, whatsAppOrderUrl } from "@/lib/order-contact";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { shopClosedPage } from "@/components/shop-closed";
import { Announcement } from "@/components/announcement";
import { ProductGallery } from "@/components/product-gallery";
import { JsonLd } from "@/components/json-ld";
import { ProductCard } from "@/components/product-card";
import { ProductCartControls } from "@/components/product-cart-controls";
import { SaveButton } from "@/components/save-button";
import { formatPrice } from "@/lib/format-price";
import {
  getCategoryCareTips,
  getPublicCategories,
  getPublicProductBySlug,
  getPublicProducts,
} from "@/lib/public-catalog";
import { getStoreSettings } from "@/lib/public-content";
import { breadcrumbJsonLd, pageMetadata, pageTitle, productJsonLd, shorten } from "@/lib/seo";
import { getStorefrontMenu } from "@/lib/menu-content-catalog";

// The page and its metadata use the same product, so read it once per request.
const getProduct = cache(getPublicProductBySlug);

type ProductPageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({
  params,
}: ProductPageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProduct(slug);
  if (!product) return {};
  return pageMetadata({
    // A search title or description from the admin is used as it is; otherwise the usual wording.
    title: product.seoTitle || pageTitle(product.name),
    description: shorten(
      product.seoDescription ||
      product.description ||
        `${product.name} by BeaulaKrafts, ${formatPrice(product.price)}. Handmade in Hyderabad and delivered across India.`,
    ),
    path: `/product/${product.slug}`,
    image: product.images.find(({ url }) => url)?.url,
  });
}

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function ProductPage({ params }: ProductPageProps) {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const { slug } = await params;
  const [product, categories, { storefront }, allProducts] = await Promise.all([
    getProduct(slug),
    getPublicCategories(),
    getStoreSettings(),
    getPublicProducts(),
  ]);
  if (!product) notFound();
  const careTips = await getCategoryCareTips(product.category.id);

  // Others from the same category, with a photo, so the row never shows empty tiles.
  const goesWellWith = allProducts
    .filter((other) =>
      other.id !== product.id &&
      other.category.id === product.category.id &&
      other.images.some(({ url }) => url !== null))
    .slice(0, 4);

  const photos = product.images.flatMap(({ id, url, alt }) => (url ? [{ id, url, alt }] : []));
  const customisationLabels = [
    product.customisations.fragrance ? "Fragrance choice" : null,
    product.customisations.colour ? "Colour choice" : null,
    product.customisations.personalisedLabels
      ? "Personalised labels"
      : null,
    product.customisations.packaging ? "Packaging choice" : null,
    product.customisations.customQuantities
      ? "Custom quantities"
      : null,
  ].filter((label): label is string => Boolean(label));

  return (
    <>
      <JsonLd data={productJsonLd(product)} />
      {/* The same trail as the Shop › category › product links at the top of the page. */}
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Shop", path: "/shop" },
          { name: product.category.name, path: `/category/${product.category.slug}` },
          { name: product.name, path: `/product/${product.slug}` },
        ])}
      />
      <Announcement />
      <Header menu={await getStorefrontMenu(categories)} />
      <main className="product-detail-page">
        <nav aria-label="Breadcrumb" className="product-breadcrumb">
          <Link href="/shop">Shop</Link>
          <span aria-hidden="true">/</span>
          <Link href={`/category/${product.category.slug}`}>
            {product.category.name}
          </Link>
          <span aria-hidden="true">/</span>
          <span>{product.name}</span>
        </nav>

        <div className="product-detail-layout">
          {photos.length > 0 ? (
            <ProductGallery name={product.name} photos={photos} />
          ) : (
            <div className="product-detail-gallery">
              <ProductArt hint={`${product.category.name} ${product.name}`} sizes="(max-width: 760px) 100vw, 52vw" />
            </div>
          )}

          <section className="product-detail-copy">
            <h1>{product.name}</h1>
            <p className="product-detail-price">
              {formatPrice(product.price)}
            </p>
            {product.description ? (
              <p className="product-detail-description">{product.description}</p>
            ) : null}
            {product.inStock ? null : (
              <p className="product-detail-status">Out of stock</p>
            )}
            <ProductCartControls
              availableQuantity={product.availableQuantity}
              colours={product.colours}
              minimumOrderQuantity={product.minimumOrderQuantity}
              imageUrl={photos[0]?.url ?? null}
              name={product.name}
              price={product.price}
              productId={product.id}
              slug={product.slug}
            />
            <SaveButton name={product.name} productId={product.id} withText />
            <p className="product-detail-delivery">
              {Number(storefront.deliveryFee) > 0
                ? `Flat ${formatPrice(storefront.deliveryFee)} delivery per order, anywhere in India.`
                : "Free delivery, anywhere in India."}
            </p>

            <div className="product-folds">
              {(product.weight && product.weightUnit) || product.size || product.burnTimeHours ? (
                <details open>
                  <summary>Product details</summary>
                  <dl className="product-detail-specs">
                    {product.weight && product.weightUnit ? (
                      <>
                        <dt>Weight</dt>
                        <dd>
                          {product.weight} {product.weightUnit}
                        </dd>
                      </>
                    ) : null}
                    {product.size ? (
                      <>
                        <dt>Size</dt>
                        <dd>
                          {[product.size.length, product.size.width, product.size.height]
                            .map((side) => String(Number(side)))
                            .join(" × ")}{" "}
                          cm
                        </dd>
                      </>
                    ) : null}
                    {product.burnTimeHours ? (
                      <>
                        <dt>Burn time</dt>
                        <dd>About {product.burnTimeHours} hours</dd>
                      </>
                    ) : null}
                  </dl>
                </details>
              ) : null}
              {product.fragrances.length > 0 ? (
                <details open>
                  <summary>Fragrances</summary>
                  <ul className="product-detail-options">
                    {product.fragrances.map((fragrance) => (
                      <li key={fragrance}>{fragrance}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {customisationLabels.length > 0 ? (
                <details>
                  <summary>Customisation</summary>
                  <ul className="product-detail-options">
                    {customisationLabels.map((label) => (
                      <li key={label}>{label}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {product.careInstructions ? (
                <details>
                  <summary>Care instructions</summary>
                  <p className="product-care-instructions">{product.careInstructions}</p>
                </details>
              ) : null}
              {careTips.length > 0 ? (
                <details>
                  <summary>Care tips</summary>
                  <ul className="product-care-tips">
                    {careTips.map((tip, index) => (
                      <li key={index}>{tip}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <details>
                <summary>Shipping and returns</summary>
                <p>
                  We deliver all over India. One flat delivery
                  charge per order is added at checkout. Please record a complete unboxing video: we
                  need it for any damage or return request.{" "}
                  <Link href="/policies/shipping">Shipping policy</Link> ·{" "}
                  <Link href="/policies/returns">Returns policy</Link>
                </p>
              </details>
            </div>

            <p className="product-detail-help">
              Questions about fragrance, gifting or bulk orders?{" "}
              <a href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">WhatsApp us</a>
              {" "}or call <a href={ORDER_PHONE_HREF}>{ORDER_PHONE_DISPLAY}</a>.
            </p>
          </section>
        </div>

        {goesWellWith.length > 0 && (
          <section aria-labelledby="goes-well-with" className="goes-well-with">
            <h2 id="goes-well-with">Goes well with</h2>
            <div className="product-grid">
              {goesWellWith.map((other) => (
                <ProductCard key={other.id} product={other} />
              ))}
            </div>
          </section>
        )}
      </main>
      <Footer categories={categories} />
    </>
  );
}
