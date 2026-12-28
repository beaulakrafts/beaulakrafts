import type { Metadata } from "next";
import { SITE_URL } from "./site-url.ts";

export const SITE_NAME = "BeaulaKrafts";
const MAX_TITLE = 60;
const MAX_DESCRIPTION = 155;

// Keeps titles short enough for search results: a long name goes without the shop's name.
export function pageTitle(name: string) {
  const full = `${name} | ${SITE_NAME}`;
  return full.length <= MAX_TITLE ? full : name;
}

export function shorten(text: string, limit = MAX_DESCRIPTION) {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= limit) return line;
  const cut = line.slice(0, limit - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), limit / 2)).replace(/[\s,;:.]+$/, "")}…`;
}

// What search engines and link previews show for a page that should be found.
export function pageMetadata({ title, description, path, image }: {
  title: string;
  description: string;
  path: string;
  image?: string | null;
}): Metadata {
  return {
    title,
    description,
    alternates: { canonical: `${SITE_URL}${path}` },
    openGraph: {
      title,
      description,
      type: "website",
      siteName: SITE_NAME,
      url: `${SITE_URL}${path}`,
      ...(image ? { images: [image] } : {}),
    },
  };
}

// The shop's own details for search engines, taken from Admin, Settings. Empty ones are left out.
export function siteJsonLd(details: { email?: string; phone?: string; sameAs?: string[] } = {}) {
  const sameAs = (details.sameAs ?? []).filter(Boolean);
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: SITE_NAME, url: `${SITE_URL}/` },
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        logo: `${SITE_URL}/icon.png`,
        ...(details.email ? { email: details.email } : {}),
        ...(details.phone ? { telephone: details.phone } : {}),
        ...(details.email || details.phone
          ? {
              contactPoint: {
                "@type": "ContactPoint",
                contactType: "customer service",
                areaServed: "IN",
                ...(details.email ? { email: details.email } : {}),
                ...(details.phone ? { telephone: details.phone } : {}),
              },
            }
          : {}),
        ...(sameAs.length ? { sameAs } : {}),
      },
    ],
  };
}

// The trail of links above a page, in order, ending with the page itself.
export function breadcrumbJsonLd(trail: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map(({ name, path }, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: `${SITE_URL}${path}`,
    })),
  };
}

export function productJsonLd(product: {
  name: string;
  slug: string;
  description: string;
  price: string;
  availableQuantity: number;
  minimumOrderQuantity: number;
  images: { url: string | null }[];
}) {
  const url = `${SITE_URL}/product/${product.slug}`;
  const images = product.images.flatMap((image) => image.url ?? []);
  const canBuy = product.availableQuantity >= product.minimumOrderQuantity;
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    url,
    ...(product.description ? { description: product.description } : {}),
    ...(images.length ? { image: images } : {}),
    brand: { "@type": "Brand", name: SITE_NAME },
    offers: {
      "@type": "Offer",
      url,
      price: product.price,
      priceCurrency: "INR",
      availability: `https://schema.org/${canBuy ? "InStock" : "OutOfStock"}`,
      itemCondition: "https://schema.org/NewCondition",
    },
  };
}

// Photos saved before descriptions could be typed have their file name stored instead
// ("WhatsApp Image 2026-08-10.jpeg"). Those are not descriptions, so they count as empty.
export function photoDescription(saved: string | null | undefined) {
  const text = (saved ?? "").trim();
  return /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(text) ? "" : text;
}

// Escapes "<" so that a product name can never close the script early.
export function jsonLdText(data: object) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
