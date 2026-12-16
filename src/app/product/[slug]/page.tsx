import type { Metadata } from "next";
import Image from "next/image";
import { ProductArt } from "@/components/product-art";
import { ORDER_PHONE_DISPLAY, ORDER_PHONE_HREF, whatsAppOrderUrl } from "@/lib/order-contact";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { shopClosedPage } from "@/components/shop-closed";
import { Announcement } from "@/components/announcement";
import { ProductCartControls } from "@/components/product-cart-controls";
import { formatPrice } from "@/lib/format-price";
import {
  getPublicCategories,
  getPublicProductBySlug,
} from "@/lib/public-catalog";
import { getStoreSettings } from "@/lib/public-content";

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
  return {
    title: `${product.name} | BeaulaKrafts`,
    description: product.description || `Discover ${product.name} by BeaulaKrafts.`,
  };
}

// Reads the live catalogue and stock, so render on request rather than at build time.
export const dynamic = "force-dynamic";

export default async function ProductPage({ params }: ProductPageProps) {
  const closed = await shopClosedPage();
  if (closed) return closed;
  const { slug } = await params;
  const [product, categories, { storefront }] = await Promise.all([
    getProduct(slug),
    getPublicCategories(),
    getStoreSettings(),
  ]);
  if (!product) notFound();

  const mainImage = product.images.find((image) => image.url !== null);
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
      <Announcement />
      <Header categories={categories} />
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
          <div className="product-detail-gallery">
            {mainImage?.url ? (
              <Image
                alt={mainImage.name}
                fill
                sizes="(max-width: 760px) 100vw, 52vw"
                src={mainImage.url}
                unoptimized
              />
            ) : (
              <ProductArt hint={`${product.category.name} ${product.name}`} sizes="(max-width: 760px) 100vw, 52vw" />
            )}
          </div>

          <section className="product-detail-copy">
            <h1>{product.name}</h1>
            <p className="product-detail-price">
              {formatPrice(product.price)}
            </p>
            {product.inStock ? null : (
              <p className="product-detail-status">Out of stock</p>
            )}

            <ProductCartControls
              availableQuantity={product.availableQuantity}
              minimumOrderQuantity={product.minimumOrderQuantity}
              imageUrl={mainImage?.url ?? null}
              name={product.name}
              price={product.price}
              productId={product.id}
              slug={product.slug}
            />
            <p className="product-detail-delivery">
              {Number(storefront.deliveryFee) > 0
                ? `Flat ${formatPrice(storefront.deliveryFee)} delivery per order, anywhere in India.`
                : "Free delivery, anywhere in India."}
            </p>

            <div className="product-folds">
              {product.description ? (
                <details open>
                  <summary>Description</summary>
                  <p className="product-detail-description">{product.description}</p>
                </details>
              ) : null}
              <details open={!product.description}>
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
                  <dt>Unit</dt>
                  <dd>{product.unit}</dd>
                </dl>
              </details>
              {product.fragrances.length > 0 ? (
                <details>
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
      </main>
      <Footer categories={categories} />
    </>
  );
}
