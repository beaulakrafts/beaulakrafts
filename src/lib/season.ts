import {
  ContentValidationError,
  WHATSAPP_LINK,
  announcements,
  flag,
  record,
  text,
  type AnnouncementMessage,
} from "./content-validation.ts";

export const SEASON_CONTENT_KEY = "season";
export const CHRISTMAS_TAG = "christmas";
export const CHRISTMAS_GIFTS_PATH = "/gifts/christmas";

// A later season, such as Diwali, adds its theme here and its own words below.
export const THEMES = { default: "Default", christmas: "Christmas" } as const;
export type ThemeId = keyof typeof THEMES;

export type ChristmasContent = {
  // Last day to order for delivery before Christmas. Empty until it is decided.
  orderBy: string;
  pageTitle: string;
  messages: AnnouncementMessage[];
  hero: {
    visible: boolean;
    label: string;
    heading: string;
    description: string;
    buttonText: string;
    bulkText: string;
    note: string;
    badge: string;
    imageId: string;
    imageAlt: string;
  };
  products: { label: string; heading: string; intro: string; badge: string };
  gifting: {
    visible: boolean;
    label: string;
    heading: string;
    description: string;
    buttonText: string;
    bulkText: string;
  };
};

export type SeasonSettings = {
  theme: ThemeId;
  startsOn: string;
  endsOn: string;
  christmas: ChristmasContent;
};

export const DEFAULT_SEASON: SeasonSettings = {
  theme: "default",
  startsOn: "",
  endsOn: "",
  christmas: {
    orderBy: "",
    pageTitle: "Christmas gifts",
    messages: [
      { text: "Christmas gifting is here · 100% soy wax · Premium fragrances", href: "" },
      { text: "Order by {date} for delivery before Christmas", href: "" },
      { text: "Gift wrapping available · WhatsApp us for bulk orders", href: WHATSAPP_LINK },
    ],
    hero: {
      visible: false,
      label: "The Christmas collection",
      heading: "Warm wishes, hand-poured.",
      description: "Soy candles for Christmas gifting and cosy winter evenings.",
      buttonText: "Shop Christmas gifts",
      bulkText: "Bulk orders on WhatsApp",
      note: "Order by {date} for delivery before Christmas",
      badge: "Gift-ready",
      imageId: "",
      imageAlt: "",
    },
    products: {
      label: "Christmas picks",
      heading: "Our candles",
      intro: "Hand-poured gifts for the people you love.",
      badge: "Christmas pick",
    },
    gifting: {
      visible: true,
      label: "Gifting made easy",
      heading: "Made for Christmas gifting",
      description:
        "Secret Santa, office gifts, family hampers or return gifts. Wrapped and ready to give, with bulk orders welcome.",
      buttonText: "Shop gifts",
      bulkText: "Bulk orders on WhatsApp",
    },
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Dates are whole days in India, written as 2026-12-25 so they compare as text.
export function indiaToday(now = new Date()) {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function formatDay(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric", month: "long", timeZone: "UTC",
  });
}

function day(source: Record<string, unknown>, key: string, label: string) {
  const value = text(source, key, label, 10, false);
  if (!value) return "";
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ContentValidationError(`${label} is not a valid date.`);
  }
  return value;
}

export function parseSeason(input: unknown): SeasonSettings {
  const root = record(input, "The seasonal theme");
  if (typeof root.theme !== "string" || !Object.hasOwn(THEMES, root.theme)) {
    throw new ContentValidationError("Choose a theme.");
  }
  const startsOn = day(root, "startsOn", "The start date");
  const endsOn = day(root, "endsOn", "The end date");
  if (startsOn && endsOn && endsOn < startsOn) {
    throw new ContentValidationError("The end date must be on or after the start date.");
  }

  const christmas = record(root.christmas, "The Christmas content");
  const hero = record(christmas.hero, "The Christmas hero");
  const products = record(christmas.products, "The Christmas products section");
  const gifting = record(christmas.gifting, "The gifting section");
  const imageId = text(hero, "imageId", "Hero photo", 36, false);
  if (imageId && !UUID.test(imageId)) {
    throw new ContentValidationError("Choose the hero photo again.");
  }

  return {
    theme: root.theme as ThemeId,
    startsOn,
    endsOn,
    christmas: {
      orderBy: day(christmas, "orderBy", "The last order date"),
      pageTitle: text(christmas, "pageTitle", "Gifts page title", 30, true),
      messages: announcements(christmas),
      hero: {
        visible: flag(hero, "visible", "The Christmas banner"),
        label: text(hero, "label", "Hero small label", 80, true),
        heading: text(hero, "heading", "Hero headline", 80, true),
        description: text(hero, "description", "Hero text", 300, true),
        buttonText: text(hero, "buttonText", "Hero button", 40, true),
        bulkText: text(hero, "bulkText", "Hero WhatsApp link", 40, true),
        note: text(hero, "note", "Hero small note", 100, false),
        badge: text(hero, "badge", "Hero photo badge", 30, false),
        imageId,
        // Read aloud to people who cannot see the photo.
        imageAlt: text(hero, "imageAlt", "Hero photo description", 160, imageId !== ""),
      },
      products: {
        label: text(products, "label", "Products small label", 80, true),
        heading: text(products, "heading", "Products heading", 120, true),
        intro: text(products, "intro", "Products text", 300, true),
        badge: text(products, "badge", "Product badge", 24, true),
      },
      gifting: {
        visible: flag(gifting, "visible", "The gifting section"),
        label: text(gifting, "label", "Gifting small label", 80, true),
        heading: text(gifting, "heading", "Gifting heading", 120, true),
        description: text(gifting, "description", "Gifting text", 400, true),
        buttonText: text(gifting, "buttonText", "Gifting button", 40, true),
        bulkText: text(gifting, "bulkText", "Gifting WhatsApp button", 40, true),
      },
    },
  };
}

// Anything unreadable means the normal shop, never a broken one.
export function mergeStoredSeason(stored: unknown): SeasonSettings {
  if (typeof stored !== "object" || stored === null) return DEFAULT_SEASON;
  const source = stored as Partial<SeasonSettings>;
  const defaults = DEFAULT_SEASON.christmas;
  const saved = (source.christmas ?? {}) as Partial<ChristmasContent>;
  try {
    return parseSeason({
      ...DEFAULT_SEASON,
      ...source,
      christmas: {
        ...defaults,
        ...saved,
        hero: { ...defaults.hero, ...saved.hero },
        products: { ...defaults.products, ...saved.products },
        gifting: { ...defaults.gifting, ...saved.gifting },
      },
    });
  } catch {
    return DEFAULT_SEASON;
  }
}

export function seasonStatus({ theme, startsOn, endsOn }: SeasonSettings, today: string) {
  if (theme === "default") return "off";
  if (startsOn && today < startsOn) return "waiting";
  if (endsOn && today > endsOn) return "ended";
  return "on";
}

// Text with {date} shows only while that order date is still to come.
export function withOrderDate(value: string, orderBy: string, today: string) {
  if (!value.includes("{date}")) return value;
  return orderBy && today <= orderBy ? value.replaceAll("{date}", formatDay(orderBy)) : "";
}
