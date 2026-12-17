import Link from "next/link";
import { whatsAppOrderUrl } from "@/lib/order-contact";
import type { ChristmasContent } from "@/lib/season";

export function ChristmasGifting({
  content,
  shopHref,
}: {
  content: ChristmasContent["gifting"];
  shopHref: string;
}) {
  return (
    <section className="gifting-section">
      <p className="eyebrow">{content.label}</p>
      <h2 className="serif">{content.heading}</h2>
      <p>{content.description}</p>
      <div className="gifting-actions">
        <Link className="button button-light" href={shopHref}>{content.buttonText}</Link>
        <a className="button button-outline-light" href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">
          {content.bulkText}
        </a>
      </div>
    </section>
  );
}
