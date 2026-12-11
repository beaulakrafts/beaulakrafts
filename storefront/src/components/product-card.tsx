import Image from "next/image";
import Link from "next/link";

type ProductCardProps = {
  name: string;
  image?: string | null;
  alt?: string;
  price?: string;
  href?: string;
  unavailable?: boolean;
};

export function ProductCard({
  name,
  image,
  alt,
  price,
  href = "#",
  unavailable = false,
}: ProductCardProps) {
  return (
    <article className="product-card">
      <Link aria-label={`View ${name}`} href={href}>
        <span className="product-image">
          {image ? (
            <Image
              src={image}
              alt={alt ?? name}
              fill
              sizes="(max-width: 760px) 45vw, 24vw"
              unoptimized
            />
          ) : (
            <span className="product-image-placeholder">Image unavailable</span>
          )}
          {unavailable ? (
            <span className="product-tag">Out of stock</span>
          ) : null}
        </span>
        <span className="product-info">
          <span className="product-name">{name}</span>
          <span className="product-price">
            {price}
          </span>
        </span>
      </Link>
      <Link className="product-link" href={href}>
        View product <span aria-hidden="true">→</span>
      </Link>
    </article>
  );
}
