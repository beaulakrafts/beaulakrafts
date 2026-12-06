import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { ProductCartControls } from "@/components/product-cart-controls";
import {
  getPublicCategories,
  getPublicProductBySlug,
} from "@/lib/public-catalog";

type ProductPageProps = {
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
}: ProductPageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await getPublicProductBySlug(slug);
  if (!product) return {};
  return {
    title: `${product.name} | BeaulaKrafts`,
    description: product.description || `Discover ${product.name} by BeaulaKrafts.`,
  };
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { slug } = await params;
  const [product, categories] = await Promise.all([
    getPublicProductBySlug(slug),
    getPublicCategories(),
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
      <div className="announcement">
        <p>Handmade with care, for the moments that matter</p>
      </div>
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
              <span className="product-detail-image-placeholder">
                Image unavailable
              </span>
            )}
          </div>

          <section className="product-detail-copy">
            <p className="eyebrow">{product.category.name}</p>
            <h1 className="serif">{product.name}</h1>
            <p className="product-detail-price">
              {formatPrice(product.price)}
            </p>
            <p className="product-detail-status">
              {product.inStock ? "Available" : "Out of stock"}
            </p>

            {product.description ? (
              <p className="product-detail-description">
                {product.description}
              </p>
            ) : null}

            <dl className="product-detail-specs">
              {product.weight && product.weightUnit ? (
                <>
                  <dt>Weight</dt>
                  <dd>
                    {product.weight} {product.weightUnit}
                  </dd>
                </>
              ) : null}
              {product.minimumOrderQuantity > 1 ? (
                <>
                  <dt>Minimum quantity</dt>
                  <dd>{product.minimumOrderQuantity}</dd>
                </>
              ) : null}
              <dt>Unit</dt>
              <dd>{product.unit}</dd>
            </dl>

            {product.fragrances.length > 0 ? (
              <div className="product-detail-options">
                <h2>Active fragrances</h2>
                <ul>
                  {product.fragrances.map((fragrance) => (
                    <li key={fragrance}>{fragrance}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {customisationLabels.length > 0 ? (
              <div className="product-detail-options">
                <h2>Customisation</h2>
                <ul>
                  {customisationLabels.map((label) => (
                    <li key={label}>{label}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <ProductCartControls
              availableQuantity={product.availableQuantity}
              imageUrl={mainImage?.url ?? null}
              minimumOrderQuantity={product.minimumOrderQuantity}
              name={product.name}
              price={product.price}
              productId={product.id}
              slug={product.slug}
            />
          </section>
        </div>
      </main>
      <Footer categories={categories} />
    </>
  );
}
