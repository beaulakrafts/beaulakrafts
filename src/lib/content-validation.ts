export const HOMEPAGE_SECTION_IDS = [
  "collections",
  "bestsellers",
  "instagram",
] as const;
export type HomepageSectionId = (typeof HOMEPAGE_SECTION_IDS)[number];

export const HOMEPAGE_SECTION_LABELS: Record<HomepageSectionId, string> = {
  collections: "Collections",
  bestsellers: "Bestsellers",
  instagram: "Studio / Instagram",
};

export const MAX_FEATURED_ITEMS = 8;
export const MAX_ANNOUNCEMENTS = 8;

// Saved in place of an address, so the number lives in one place only.
export const WHATSAPP_LINK = "whatsapp";
export type AnnouncementMessage = { text: string; href: string };

export const USP_ICON_LABELS = {
  leaf: "Leaf",
  scent: "Fragrance",
  hand: "Hand and heart",
  gift: "Gift box",
  flame: "Flame",
  heart: "Heart",
  drop: "Drop",
  star: "Sparkle",
} as const;
export type UspIconId = keyof typeof USP_ICON_LABELS;
export type UspItem = { icon: UspIconId; heading: string; text: string };
export const USP_ITEM_COUNT = 4;

export type FaqItem = { question: string; answer: string; href: string };
export const MAX_FAQ_ITEMS = 10;

export type HomepageContent = {
  announcement: { messages: AnnouncementMessage[] };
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
    // A photo from Images; "" shows the first bestseller's photo instead.
    imageId: string;
    // An optional photo for phones; "" uses the main photo there too.
    mobileImageId: string;
    imageAlt: string;
  };
  usp: { visible: boolean; items: UspItem[] };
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
  // The Our Story page.
  story: { eyebrow: string; heading: string; text: string };
  instagram: { visible: boolean };
  // Questions and answers near the bottom of the homepage.
  faq: { visible: boolean; heading: string; helpText: string; items: FaqItem[] };
  sectionOrder: HomepageSectionId[];
};

// The storefront shows this until something is published from the admin.
export const DEFAULT_HOMEPAGE_CONTENT: HomepageContent = {
  announcement: {
    messages: [
      { text: "100% soy wax · Premium fragrances", href: "" },
      { text: "Hand-poured in small batches in Hyderabad", href: "" },
      { text: "Flat {delivery} delivery anywhere in India", href: "" },
      { text: "Gifting or bulk orders? WhatsApp us", href: WHATSAPP_LINK },
      { text: "Flame-free wax sachets for wardrobes and drawers", href: "/category/wax-sachets" },
    ],
  },
  promoBanner: { visible: false, text: "", ctaText: "", ctaHref: "" },
  hero: {
    eyebrow: "Small-batch, handmade with heart",
    heading: "A little warmth, made by hand.",
    description:
      "Handmade soy candles and scented creations, made to bring a little calm to your home and a little joy to someone's day.",
    ctaText: "Shop Collection",
    imageId: "",
    mobileImageId: "",
    imageAlt: "",
  },
  usp: {
    visible: true,
    items: [
      { icon: "leaf", heading: "100% soy wax", text: "Natural, plant-based wax for a slow, clean burn" },
      { icon: "scent", heading: "Premium fragrances", text: "Rich, long-lasting scents that fill the room without being overpowering" },
      { icon: "hand", heading: "Hand-poured in Hyderabad", text: "Made by hand in small batches, never mass-produced" },
      { icon: "gift", heading: "Gift-ready", text: "Beautifully packed and ready to give" },
    ],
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
  story: {
    eyebrow: "A little about us",
    heading: "Created to be remembered.",
    text: "BeaulaKrafts is a handmade candle and gifting brand, creating warm, thoughtful pieces for the everyday and the occasions you hold close.\n\nEach creation begins with a love for making the ordinary feel a little more personal.",
  },
  instagram: { visible: true },
  // Hidden until the owner checks the answers and turns it on.
  faq: {
    visible: false,
    heading: "Questions, answered",
    helpText: "Can't find your answer? We're happy to help.",
    items: [
      {
        question: "How much is delivery?",
        answer: "Flat {delivery} delivery anywhere in India. You'll see the full total before you pay.",
        href: "/policies/shipping",
      },
      {
        question: "How long will my order take?",
        answer: "Every piece is handmade, so please allow 5–6 days for us to make and pack your order, plus the courier's time. You can follow your order on the Track Order page.",
        href: "/track-order",
      },
      {
        question: "How can I pay?",
        answer: "Pay securely at checkout by card, UPI or the other options shown there. Payments are handled by Razorpay.",
        href: "",
      },
      {
        question: "What if something arrives broken?",
        answer: "Please record an unboxing video, starting with the sealed parcel. Send it with your order number on WhatsApp or by email, and we'll arrange a replacement or refund.",
        href: "/policies/returns",
      },
      {
        question: "Will my candle melt in the heat?",
        answer: "Soy wax softens in strong heat. Please bring your parcel indoors soon after delivery and keep your candles somewhere cool.",
        href: "",
      },
      {
        question: "How do I get the best burn?",
        answer: "On the first light, let the top melt right to the edge. Trim the wick before each use, and burn for no more than 4 hours at a time.",
        href: "",
      },
      {
        question: "Can I cancel my order?",
        answer: "Yes, within 24 hours of ordering. Message us on WhatsApp or email us with your order details.",
        href: "",
      },
    ],
  },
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

export function record(value: unknown, label: string) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ContentValidationError(`${label} is invalid.`);
  }
  return value as Record<string, unknown>;
}

export function text(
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

export function flag(source: Record<string, unknown>, key: string, label: string) {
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

export function announcements(source: Record<string, unknown>): AnnouncementMessage[] {
  const raw = source.messages;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ContentValidationError(
      "Keep at least one top bar message. To hide the bar, use Settings.",
    );
  }
  if (raw.length > MAX_ANNOUNCEMENTS) {
    throw new ContentValidationError(`Use at most ${MAX_ANNOUNCEMENTS} top bar messages.`);
  }
  return raw.map((item, index) => {
    const label = `Top bar message ${index + 1}`;
    const message = record(item, label);
    const href = text(message, "href", `${label} link`, 200, false);
    if (href && href !== WHATSAPP_LINK && !isSafeLink(href)) {
      throw new ContentValidationError(`${label}: the link must start with /, # or https://.`);
    }
    return { text: text(message, "text", label, 80, true), href };
  });
}

function faqItems(source: Record<string, unknown>, visible: boolean): FaqItem[] {
  const raw = source.items;
  if (!Array.isArray(raw)) {
    throw new ContentValidationError("The questions are invalid.");
  }
  if (raw.length > MAX_FAQ_ITEMS) {
    throw new ContentValidationError(`Use at most ${MAX_FAQ_ITEMS} questions.`);
  }
  if (visible && raw.length === 0) {
    throw new ContentValidationError("Add a question, or untick “Show this section”.");
  }
  return raw.map((item, index) => {
    const label = `Question ${index + 1}`;
    const entry = record(item, label);
    const href = text(entry, "href", `${label} link`, 200, false);
    if (href && !isSafeLink(href)) {
      throw new ContentValidationError(`${label}: the link must start with / or https://.`);
    }
    return {
      question: text(entry, "question", label, 120, true),
      answer: text(entry, "answer", `${label} answer`, 600, true),
      href,
    };
  });
}

function uspItems(source: Record<string, unknown>): UspItem[] {
  const raw = source.items;
  if (!Array.isArray(raw) || raw.length !== USP_ITEM_COUNT) {
    throw new ContentValidationError(`The selling points need ${USP_ITEM_COUNT} items.`);
  }
  return raw.map((item, index) => {
    const label = `Selling point ${index + 1}`;
    const point = record(item, label);
    if (typeof point.icon !== "string" || !Object.hasOwn(USP_ICON_LABELS, point.icon)) {
      throw new ContentValidationError(`${label}: choose an icon.`);
    }
    return {
      icon: point.icon as UspIconId,
      heading: text(point, "heading", `${label} heading`, 40, true),
      text: text(point, "text", `${label} text`, 120, true),
    };
  });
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

  const announcement = record(root.announcement, "Top bar");
  const hero = record(root.hero, "Hero");
  const usp = record(root.usp, "Selling points");
  const collections = record(root.collections, "Collections");
  const bestsellers = record(root.bestsellers, "Bestsellers");
  const story = record(root.story, "Our story");
  const instagram = record(root.instagram, "Studio");
  const faq = record(root.faq, "Questions");
  const faqVisible = flag(faq, "visible", "Questions");

  // Older saved content still lists sections that have left the home page.
  const order = Array.isArray(root.sectionOrder)
    ? root.sectionOrder.filter((id) => id !== "gifting" && id !== "story")
    : root.sectionOrder;
  if (
    !Array.isArray(order) ||
    order.length !== HOMEPAGE_SECTION_IDS.length ||
    new Set(order).size !== order.length ||
    !order.every((id) => (HOMEPAGE_SECTION_IDS as readonly unknown[]).includes(id))
  ) {
    throw new ContentValidationError("The section order is invalid.");
  }

  return {
    announcement: { messages: announcements(announcement) },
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
      ...heroPhoto(hero),
    },
    usp: {
      visible: flag(usp, "visible", "Selling points"),
      items: uspItems(usp),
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
    story: {
      eyebrow: text(story, "eyebrow", "Our story small label", 80, true),
      heading: text(story, "heading", "Our story heading", 120, true),
      text: text(story, "text", "Our story text", 5000, true),
    },
    instagram: { visible: flag(instagram, "visible", "Studio") },
    faq: {
      visible: faqVisible,
      heading: text(faq, "heading", "Questions heading", 80, true),
      helpText: text(faq, "helpText", "Questions closing line", 160, false),
      items: faqItems(faq, faqVisible),
    },
    sectionOrder: order as HomepageSectionId[],
  };
}

function heroPhoto(hero: Record<string, unknown>) {
  const imageId = text(hero, "imageId", "Hero photo", 36, false);
  if (imageId && !UUID.test(imageId)) {
    throw new ContentValidationError("The hero photo is invalid. Choose it again.");
  }
  const mobileImageId = text(hero, "mobileImageId", "Phone photo", 36, false);
  if (mobileImageId && !UUID.test(mobileImageId)) {
    throw new ContentValidationError("The phone photo is invalid. Choose it again.");
  }
  const imageAlt = text(hero, "imageAlt", "Hero photo description", 160, false);
  const hasPhoto = Boolean(imageId || mobileImageId);
  if (hasPhoto && !imageAlt) {
    throw new ContentValidationError(
      "Describe the hero photo in a few words, for people who can't see it.",
    );
  }
  return { imageId, mobileImageId, imageAlt: hasPhoto ? imageAlt : "" };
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
