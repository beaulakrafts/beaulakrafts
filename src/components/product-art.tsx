import Image from "next/image";

// Brand illustrations stand in for product photography until real photos are
// uploaded. The caption keeps it clear that these are not product photos.
const ART = [
  { match: /sachet/i, src: "/images/sachet.svg", label: "wax sachet" },
  { match: /hamper|gift|set/i, src: "/images/giftset.svg", label: "gift set" },
  { match: /decorative|pillar|shaped/i, src: "/images/candle-moss.svg", label: "decorative candle" },
] as const;

export function productArtFor(hint = ""): { src: string; alt: string } {
  const art = ART.find((entry) => entry.match.test(hint));
  return art
    ? { src: art.src, alt: `Illustration of a ${art.label}` }
    : { src: "/images/candle-amber.svg", alt: "Illustration of a candle" };
}

export function ProductArt({
  hint,
  sizes,
  caption = true,
}: {
  hint?: string;
  sizes: string;
  caption?: boolean;
}) {
  const art = productArtFor(hint);
  return (
    <span className="product-art">
      <Image alt={art.alt} fill sizes={sizes} src={art.src} />
      {caption ? <span className="product-art-caption">Photo coming soon</span> : null}
    </span>
  );
}
