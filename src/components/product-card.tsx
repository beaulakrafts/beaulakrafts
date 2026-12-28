import Link from "next/link";
import { ProtectedImage as Image } from "@/components/protected-image";
import { CardCartButton } from "@/components/card-cart-button";
import { ProductArt } from "@/components/product-art";
import { SaveButton } from "@/components/save-button";
import { formatPrice } from "@/lib/format-price";
import type { PublicProduct } from "@/lib/public-catalog";

const IMAGE_SIZES = "(max-width: 760px) 45vw, 24vw";

// Same number the admin dashboard uses for low stock.
const LOW_STOCK = 5;
// Cards show at most this many fragrance names, to keep them tidy.
const MAX_SCENTS = 2;

// Cards near the top of a page load their photo straight away.
export function ProductCard({ product, eager = false }: { product: PublicProduct; eager?: boolean }) {
  const { name, slug, price, minimumOrderQuantity } = product;
  const href = `/product/${slug}`;
  const photo = product.images.find((item) => item.url !== null);
  const image = photo?.url ?? null;
  // Not just the name, which the card already shows as text beside the photo.
  const alt = photo?.alt || `${name} by BeaulaKrafts`;
  const canAdd = product.availableQuantity >= minimumOrderQuantity;
  const scents = product.fragrances.slice(0, MAX_SCENTS);
  const moreScents = product.fragrances.length - scents.length;
  const fewLeft = canAdd && product.availableQuantity <= LOW_STOCK;

  return (
    <article className="product-card">
      <Link className="product-card-link" href={href} prefetch>
        <span className="product-image">
          {image ? (
            <Image alt={alt} fill loading={eager ? "eager" : "lazy"} sizes={IMAGE_SIZES} src={image} />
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
        {scents.length > 0 && (
          <span className="product-scents">
            {scents.map((scent) => (
              <span className="product-scent" key={scent}>{scent}</span>
            ))}
            {moreScents > 0 && <span className="product-scent">+{moreScents} more</span>}
          </span>
        )}
        <span className="product-price">{formatPrice(price)}</span>
        {fewLeft && <span className="product-stock">Only {product.availableQuantity} left</span>}
      </Link>
      <SaveButton name={name} productId={product.id} />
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
        <Link aria-label={`View ${name}`} className="card-button" href={href}>
          View product
        </Link>
      )}
    </article>
  );
}
