import Image from "next/image";
import Link from "next/link";
import { DEFAULT_HOMEPAGE_CONTENT, type HomepageContent } from "@/lib/content-validation";

export function Hero({
  content = DEFAULT_HOMEPAGE_CONTENT.hero,
  ctaHref,
  photo,
}: {
  content?: HomepageContent["hero"];
  ctaHref: string;
  photo?: { href: string; name: string; url: string };
}) {
  return (
    <section className="hero">
      <div className={photo ? "hero-inner" : "hero-inner hero-inner-plain"}>
        <div className="hero-copy">
          <p className="eyebrow">{content.eyebrow}</p>
          <h1 className="serif">{content.heading}</h1>
          <p className="hero-description">{content.description}</p>
          <div className="hero-actions">
            <Link className="button button-dark" href={ctaHref}>
              {content.ctaText}
            </Link>
          </div>
        </div>
        {photo && (
          <Link className="hero-photo" href={photo.href}>
            <Image
              alt={photo.name}
              fetchPriority="high"
              fill
              loading="eager"
              sizes="(max-width: 760px) 100vw, 50vw"
              src={photo.url}
              unoptimized
            />
          </Link>
        )}
      </div>
    </section>
  );
}
