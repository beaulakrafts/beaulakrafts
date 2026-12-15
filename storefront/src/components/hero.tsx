import Image from "next/image";
import Link from "next/link";
import { DEFAULT_HOMEPAGE_CONTENT, type HomepageContent } from "@/lib/content-validation";

export function Hero({
  content = DEFAULT_HOMEPAGE_CONTENT.hero,
}: {
  content?: HomepageContent["hero"];
}) {
  return (
    <section className="hero">
      <div className="hero-inner">
        <div className="hero-copy">
          <p className="eyebrow">{content.eyebrow}</p>
          <h1 className="serif">{content.heading}</h1>
          <p className="hero-description">{content.description}</p>
          <div className="hero-actions">
            <Link className="button button-dark" href="#collections">
              {content.ctaText}
            </Link>
            <Link className="text-link" href="#gifting">
              {content.secondaryCtaText} <span aria-hidden="true">→</span>
            </Link>
          </div>
          <p className="hero-note">Illustrated product previews · Photography coming soon</p>
        </div>
        <div className="hero-art">
          <div className="hero-art-main">
            <Image
              src="/images/candle-amber.svg"
              alt="Illustration of a candle in an amber glass vessel"
              fill
              loading="eager"
              fetchPriority="high"
              sizes="(max-width: 760px) 78vw, 43vw"
            />
          </div>
          <div className="hero-art-accent">
            <Image
              src="/images/giftset.svg"
              alt="Illustration of a small candle gift set"
              fill
              sizes="(max-width: 760px) 35vw, 18vw"
            />
          </div>
          <div aria-hidden="true" className="hero-stamp serif">
            made<br />with care
          </div>
        </div>
      </div>
    </section>
  );
}
