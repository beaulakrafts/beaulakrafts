import Image from "next/image";
import Link from "next/link";

export function Hero() {
  return (
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow">Small-batch, handmade with heart</p>
        <h1 className="serif">A little warmth, made by hand.</h1>
        <p className="hero-description">
          Handmade soy candles and scented creations, made to bring a little
          calm to your home and a little joy to someone&apos;s day.
        </p>
        <div className="hero-actions">
          <Link className="button button-dark" href="#collections">
            Shop Collection
          </Link>
          <Link className="text-link" href="#gifting">
            Explore Gifting <span aria-hidden="true">→</span>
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
    </section>
  );
}
