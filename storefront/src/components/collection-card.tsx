import Image from "next/image";
import Link from "next/link";
import { ProductArt } from "@/components/product-art";

type CollectionCardProps = {
  title: string;
  description: string;
  image?: string | null;
  alt?: string;
  href: string;
};

export function CollectionCard({
  title,
  description,
  image,
  alt,
  href,
}: CollectionCardProps) {
  return (
    <Link className="collection-card" href={href}>
      <span className="collection-image">
        {image ? (
          <Image
            src={image}
            alt={alt ?? title}
            fill
            sizes="(max-width: 760px) 80vw, 24vw"
            unoptimized
          />
        ) : (
          <ProductArt caption={false} hint={title} sizes="(max-width: 760px) 80vw, 24vw" />
        )}
      </span>
      <span className="collection-details">
        <span>
          <span className="collection-title">{title}</span>
          <span className="collection-description">{description}</span>
        </span>
        <span aria-hidden="true" className="collection-arrow">
          ↗
        </span>
      </span>
    </Link>
  );
}
