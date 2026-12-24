import Image from "next/image";
import Link from "next/link";
import { DEFAULT_HOMEPAGE_CONTENT, type HomepageContent } from "@/lib/content-validation";

// With a photo the hero is one photo, one line and one button.
export function Hero({
  content = DEFAULT_HOMEPAGE_CONTENT.hero,
  ctaHref,
  image = null,
}: {
  content?: HomepageContent["hero"];
  ctaHref: string;
  image?: { url: string; alt: string } | null;
}) {
  if (image) {
    return (
      <section className="hero hero-with-photo">
        <div className="hero-photo">
          <Image
            alt={image.alt}
            fetchPriority="high"
            fill
            loading="eager"
            sizes="100vw"
            src={image.url}
            unoptimized
          />
        </div>
        <div className="hero-copy">
          <h1 className="serif">{content.heading}</h1>
          <Link className="button hero-photo-button" href={ctaHref}>
            {content.ctaText}
          </Link>
        </div>
      </section>
    );
  }
  return (
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow">{content.eyebrow}</p>
        <h1 className="serif">{content.heading}</h1>
        <p className="hero-description">{content.description}</p>
        <Link className="button button-dark" href={ctaHref}>
          {content.ctaText}
        </Link>
      </div>
    </section>
  );
}
