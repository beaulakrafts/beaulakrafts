import Image, { getImageProps } from "next/image";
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
  image?: { url: string; alt: string; mobileUrl?: string } | null;
}) {
  if (image) {
    const photo = {
      alt: image.alt,
      fetchPriority: "high",
      fill: true,
      loading: "eager",
      sizes: "100vw",
      unoptimized: true,
    } as const;
    return (
      <section className="hero hero-with-photo">
        <div className={`hero-photo${image.mobileUrl ? " hero-photo-has-mobile" : ""}`}>
          {image.mobileUrl ? (
            // Phones load only their own photo, and computers only theirs.
            <picture>
              <source media="(max-width: 760px)" srcSet={image.mobileUrl} />
              <img {...getImageProps({ ...photo, src: image.url }).props} alt={image.alt} />
            </picture>
          ) : (
            <Image {...photo} alt={image.alt} src={image.url} />
          )}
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
