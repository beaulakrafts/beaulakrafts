export const HOMEPAGE_SECTION_IDS = [
  "collections",
  "bestsellers",
  "story",
  "gifting",
  "instagram",
] as const;
export type HomepageSectionId = (typeof HOMEPAGE_SECTION_IDS)[number];

export const HOMEPAGE_SECTION_LABELS: Record<HomepageSectionId, string> = {
  collections: "Collections",
  bestsellers: "Bestsellers",
  story: "Our story",
  gifting: "Gifting",
  instagram: "Studio / Instagram",
};

export const MAX_FEATURED_ITEMS = 8;

export type HomepageContent = {
  promoBanner: {
    visible: boolean;
    text: string;
    ctaText: string;
    ctaHref: string;
  };
  hero: {
    eyebrow: string;
    heading: string;
    description: string;
    ctaText: string;
    secondaryCtaText: string;
  };
  collections: {
    visible: boolean;
    eyebrow: string;
    heading: string;
    intro: string;
    categoryIds: string[];
  };
  bestsellers: {
    visible: boolean;
    eyebrow: string;
    heading: string;
    intro: string;
    productIds: string[];
  };
  story: { visible: boolean };
  gifting: {
    visible: boolean;
    eyebrow: string;
    heading: string;
    intro: string;
    ctaText: string;
  };
  instagram: { visible: boolean };
  sectionOrder: HomepageSectionId[];
};

// These match the text the storefront rendered before content management.
export const DEFAULT_HOMEPAGE_CONTENT: HomepageContent = {
  promoBanner: { visible: false, text: "", ctaText: "", ctaHref: "" },
  hero: {
    eyebrow: "Small-batch, handmade with heart",
    heading: "A little warmth, made by hand.",
    description:
      "Handmade soy candles and scented creations, made to bring a little calm to your home and a little joy to someone's day.",
    ctaText: "Shop Collection",
    secondaryCtaText: "Explore Gifting",
  },
  collections: {
    visible: true,
    eyebrow: "Find your little ritual",
    heading: "Made for giving. Lovely to keep.",
    intro:
      "Explore thoughtful pieces for home, celebration and everything in between.",
    categoryIds: [],
  },
  bestsellers: {
    visible: true,
    eyebrow: "Our candles and gifts",
    heading: "A few things we make",
    intro: "Discover handcrafted candles and thoughtful gifts.",
    productIds: [],
  },
  story: { visible: true },
  gifting: {
    visible: true,
    eyebrow: "For the people you celebrate",
    heading: "A thoughtful gift says it all.",
    intro: "Making a moment feel personal is our favourite part.",
    ctaText: "Tell us what you have in mind",
  },
  instagram: { visible: true },
  sectionOrder: [...HOMEPAGE_SECTION_IDS],
};

export class ContentValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ContentValidationError";
    this.status = status;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function record(value: unknown, label: string) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ContentValidationError(`${label} is invalid.`);
  }
  return value as Record<string, unknown>;
}

function text(
  source: Record<string, unknown>,
  key: string,
  label: string,
  max: number,
  required: boolean,
) {
  const raw = source[key];
  if (typeof raw !== "string") {
    throw new ContentValidationError(`${label} is required.`);
  }
  const value = raw.trim();
  if (required && value.length === 0) {
    throw new ContentValidationError(`${label} is required.`);
  }
  if (value.length > max) {
    throw new ContentValidationError(
      `${label} must be ${max} characters or fewer.`,
    );
  }
  if (/[<>]/.test(value)) {
    throw new ContentValidationError(`${label} cannot contain < or >.`);
  }
  return value;
}

function flag(source: Record<string, unknown>, key: string, label: string) {
  if (typeof source[key] !== "boolean") {
    throw new ContentValidationError(`${label} visibility is invalid.`);
  }
  return source[key] as boolean;
}

function ids(source: Record<string, unknown>, key: string, label: string) {
  const raw = source[key];
  if (!Array.isArray(raw)) {
    throw new ContentValidationError(`${label} selection is invalid.`);
  }
  if (raw.length > MAX_FEATURED_ITEMS) {
    throw new ContentValidationError(
      `Choose at most ${MAX_FEATURED_ITEMS} ${label.toLowerCase()}.`,
    );
  }
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || !UUID.test(item)) {
      throw new ContentValidationError(`${label} selection is invalid.`);
    }
    if (seen.has(item.toLowerCase())) {
      throw new ContentValidationError(`${label} cannot be selected twice.`);
    }
    seen.add(item.toLowerCase());
  }
  return raw as string[];
}

export function isSafeLink(value: string) {
  return /^(\/(?!\/)|#|https:\/\/)[^\s<>"']*$/.test(value);
}

export function parseHomepageContent(input: unknown): HomepageContent {
  const root = record(input, "Content");

  const promo = record(root.promoBanner, "Promotional banner");
  const promoVisible = flag(promo, "visible", "Promotional banner");
  const promoText = text(promo, "text", "Banner text", 160, promoVisible);
  const promoCta = text(promo, "ctaText", "Banner button text", 40, false);
  const promoHref = text(promo, "ctaHref", "Banner link", 200, false);
  if ((promoCta === "") !== (promoHref === "")) {
    throw new ContentValidationError(
      "Enter both the banner button text and link, or leave both empty.",
    );
  }
  if (promoHref && !isSafeLink(promoHref)) {
    throw new ContentValidationError(
      "The banner link must start with /, # or https://.",
    );
  }

  const hero = record(root.hero, "Hero");
  const collections = record(root.collections, "Collections");
  const bestsellers = record(root.bestsellers, "Bestsellers");
  const story = record(root.story, "Our story");
  const gifting = record(root.gifting, "Gifting");
  const instagram = record(root.instagram, "Studio");

  const order = root.sectionOrder;
  if (
    !Array.isArray(order) ||
    order.length !== HOMEPAGE_SECTION_IDS.length ||
    new Set(order).size !== order.length ||
    !order.every((id) => (HOMEPAGE_SECTION_IDS as readonly unknown[]).includes(id))
  ) {
    throw new ContentValidationError("The section order is invalid.");
  }

  return {
    promoBanner: {
      visible: promoVisible,
      text: promoText,
      ctaText: promoCta,
      ctaHref: promoHref,
    },
    hero: {
      eyebrow: text(hero, "eyebrow", "Hero eyebrow", 80, true),
      heading: text(hero, "heading", "Hero heading", 120, true),
      description: text(hero, "description", "Hero description", 400, true),
      ctaText: text(hero, "ctaText", "Hero button text", 40, true),
      secondaryCtaText: text(hero, "secondaryCtaText", "Hero link text", 40, true),
    },
    collections: {
      visible: flag(collections, "visible", "Collections"),
      eyebrow: text(collections, "eyebrow", "Collections eyebrow", 80, true),
      heading: text(collections, "heading", "Collections heading", 120, true),
      intro: text(collections, "intro", "Collections description", 400, true),
      categoryIds: ids(collections, "categoryIds", "Categories"),
    },
    bestsellers: {
      visible: flag(bestsellers, "visible", "Bestsellers"),
      eyebrow: text(bestsellers, "eyebrow", "Bestsellers eyebrow", 80, true),
      heading: text(bestsellers, "heading", "Bestsellers heading", 120, true),
      intro: text(bestsellers, "intro", "Bestsellers description", 400, true),
      productIds: ids(bestsellers, "productIds", "Products"),
    },
    story: { visible: flag(story, "visible", "Our story") },
    gifting: {
      visible: flag(gifting, "visible", "Gifting"),
      eyebrow: text(gifting, "eyebrow", "Gifting eyebrow", 80, true),
      heading: text(gifting, "heading", "Gifting heading", 120, true),
      intro: text(gifting, "intro", "Gifting description", 400, true),
      ctaText: text(gifting, "ctaText", "Gifting button text", 40, true),
    },
    instagram: { visible: flag(instagram, "visible", "Studio") },
    sectionOrder: order as HomepageSectionId[],
  };
}

// Stored rows may predate newer fields, so missing fields use the defaults.
export function mergeStoredContent(stored: unknown): HomepageContent {
  if (typeof stored !== "object" || stored === null) {
    return DEFAULT_HOMEPAGE_CONTENT;
  }
  const source = stored as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...DEFAULT_HOMEPAGE_CONTENT };
  for (const [key, fallback] of Object.entries(DEFAULT_HOMEPAGE_CONTENT)) {
    const value = source[key];
    merged[key] =
      Array.isArray(fallback) || typeof fallback !== "object"
        ? (value ?? fallback)
        : {
            ...fallback,
            ...(typeof value === "object" && value !== null ? value : {}),
          };
  }
  try {
    return parseHomepageContent(merged);
  } catch {
    return DEFAULT_HOMEPAGE_CONTENT;
  }
}
