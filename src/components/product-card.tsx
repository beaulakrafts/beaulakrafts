import Image from "next/image";
import Link from "next/link";
import { CardCartButton } from "@/components/card-cart-button";
import { ProductArt } from "@/components/product-art";
import { formatPrice } from "@/lib/format-price";
import type { PublicProduct } from "@/lib/public-catalog";

const IMAGE_SIZES = "(max-width: 760px) 45vw, 24vw";

// Cards near the top of a page load their photo straight away.
export function ProductCard({ product, eager = false }: { product: PublicProduct; eager?: boolean }) {
  const { name, slug, price, minimumOrderQuantity } = product;
  const href = `/product/${slug}`;
  const image = product.images.find((item) => item.url !== null)?.url ?? null;
  const canAdd = product.availableQuantity >= minimumOrderQuantity;

  return (
    <article className="product-card">
      <Link className="product-card-link" href={href} prefetch>
        <span className="product-image">
          {image ? (
            <Image alt="" fill loading={eager ? "eager" : "lazy"} sizes={IMAGE_SIZES} src={image} unoptimized />
          ) : (
            <ProductArt hint={`${product.category.name} ${name}`} sizes={IMAGE_SIZES} />
          )}
          {!product.inStock ? (
            <span className="product-tag">Out of stock</span>
          ) : product.seasonBadge ? (
            <span className="product-tag season-badge">{product.seasonBadge}</span>
          ) : null}
        </span>
        <span className="product-name">{name}</span>
        <span className="product-price">{formatPrice(price)}</span>
      </Link>
      {canAdd && product.colours.length > 0 ? (
        <Link aria-label={`Choose a colour: ${name}`} className="card-button" href={href}>
          Choose colour
        </Link>
      ) : canAdd ? (
        <CardCartButton
          imageUrl={image}
          minimumOrderQuantity={minimumOrderQuantity}
          name={name}
          price={price}
          productId={product.id}
          slug={slug}
        />
      ) : (
        <Link aria-label={`View ${name}`} className="card-button card-button-outline" href={href}>
          View product
        </Link>
      )}
    </article>
  );
}
