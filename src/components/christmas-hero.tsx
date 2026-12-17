import Image from "next/image";
import Link from "next/link";
import { PineSprig } from "@/components/season-art";
import { whatsAppOrderUrl } from "@/lib/order-contact";
import { withOrderDate, type ChristmasContent } from "@/lib/season";

export function ChristmasHero({
  content: { hero, orderBy },
  image,
  shopHref,
  today,
}: {
  content: ChristmasContent;
  image: { url: string; alt: string } | null;
  shopHref: string;
  today: string;
}) {
  const note = withOrderDate(hero.note, orderBy, today);
  return (
    <section className="hero christmas-hero">
      <PineSprig corner="start" />
      <PineSprig corner="end" />
      <div className={image ? "christmas-hero-inner" : "christmas-hero-inner christmas-hero-plain"}>
        <div className="christmas-hero-copy">
          <p className="eyebrow">{hero.label}</p>
          <h1 className="serif">
            {/* A hyphenated word such as "hand-poured." never splits across lines. */}
            {hero.heading.split(" ").map((word, index) => (
              <span key={index}>
                {index > 0 && " "}
                {word.includes("-") ? <span className="nowrap">{word}</span> : word}
              </span>
            ))}
          </h1>
          <p className="hero-description">{hero.description}</p>
          <div className="christmas-hero-actions">
            <Link className="button button-accent" href={shopHref}>{hero.buttonText}</Link>
            <a className="text-link" href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">
              {hero.bulkText}
            </a>
          </div>
          {note && <p className="christmas-hero-note">{note}</p>}
        </div>
        {image && (
          <div className="christmas-hero-frame">
            <div className="christmas-hero-photo">
              <Image
                alt={image.alt}
                fetchPriority="high"
                fill
                loading="eager"
                sizes="(max-width: 760px) 90vw, 440px"
                src={image.url}
                unoptimized
              />
            </div>
            {hero.badge && <span className="christmas-hero-badge">{hero.badge}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
