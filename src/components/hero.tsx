import Link from "next/link";
import { DEFAULT_HOMEPAGE_CONTENT, type HomepageContent } from "@/lib/content-validation";

export function Hero({
  content = DEFAULT_HOMEPAGE_CONTENT.hero,
  ctaHref,
}: {
  content?: HomepageContent["hero"];
  ctaHref: string;
}) {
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
