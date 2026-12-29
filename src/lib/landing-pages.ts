// Landing pages for gift searches, such as return gifts in Hyderabad. All of them are kept
// in one website content row; each page has its own published switch. A page that is not
// published can only be seen by a signed-in admin, and is left out of the sitemap.

export const LANDING_CONTENT_KEY = "landing-pages";
export const LANDING_PATH = "/gifts";
export const MAX_LANDING_PAGES = 10;
export const MAX_LANDING_PRODUCTS = 12;
export const MAX_LANDING_QUESTIONS = 6;
// Addresses already used under /gifts.
const RESERVED_SLUGS = new Set(["christmas"]);

export type LandingQuestion = { question: string; answer: string };

export type LandingPage = {
  slug: string;
  published: boolean;
  heading: string;
  intro: string;
  productIds: string[];
  // Shows every product in the shop instead of the chosen ones.
  showAllProducts: boolean;
  questions: LandingQuestion[];
  // Filled in for the customer when they tap the WhatsApp button.
  whatsappText: string;
  seoTitle: string;
  seoDescription: string;
};

// Starting drafts. [CONFIRM] marks a fact only the owner can give.
export const DEFAULT_LANDING_PAGES: LandingPage[] = [
  {
    slug: "return-gifts-hyderabad",
    published: false,
    heading: "Return gifts in Hyderabad",
    intro:
      "Small handmade candles and wax sachets for weddings, birthdays and poojas. Tell us how many you need and your date.",
    productIds: [],
    showAllProducts: false,
    questions: [
      {
        question: "Is there a minimum?",
        answer: "Bulk orders start from 25 pieces. For fewer, you can order straight from the shop.",
      },
      {
        question: "How early should I order?",
        answer: "Please message us at least 2–3 weeks before your date, as every piece is handmade.",
      },
      {
        question: "Can you add a name or message?",
        answer: "Yes, we can add personalised labels on products that offer it. Tell us the wording and colours.",
      },
      {
        question: "Can I collect in Hyderabad?",
        answer: "[CONFIRM: can customers collect, or do you only deliver?] We deliver anywhere in India.",
      },
    ],
    whatsappText: "Hello BeaulaKrafts, I am looking for return gifts. Quantity: . Date needed: .",
    seoTitle: "Return Gifts in Hyderabad | Handmade Soy Candles",
    seoDescription:
      "Handmade soy candles and wax sachets as return gifts for weddings, birthdays and poojas. Hand-poured in Hyderabad. Bulk orders from 25 pieces.",
  },
  {
    slug: "bulk-corporate-candle-gifts",
    published: false,
    heading: "Bulk and corporate candle gifts",
    intro:
      "Handmade soy candles and wax sachets for your team, clients or event. Message us your quantity and date for a price.",
    productIds: [],
    showAllProducts: false,
    questions: [
      {
        question: "Is there a minimum?",
        answer: "Bulk orders start from 25 pieces.",
      },
      {
        question: "Do you give a better price for bulk orders?",
        answer: "Yes, larger orders get a lower price per piece. Message us your quantity for a quote.",
      },
      {
        question: "How early should I order?",
        answer: "Please message us at least 2–3 weeks before your date. For urgent dates, ask us and we will tell you what is possible.",
      },
      {
        question: "Can you add our company name or logo?",
        answer: "[CONFIRM: do you add logos, or only names on labels?]",
      },
      {
        question: "Do you give a GST invoice?",
        answer: "[CONFIRM: yes or no.]",
      },
    ],
    whatsappText: "Hello BeaulaKrafts, I would like a quote for a bulk order. Quantity: . Date needed: .",
    seoTitle: "Bulk & Corporate Candle Gifts | BeaulaKrafts",
    seoDescription:
      "Handmade soy candles and wax sachets for corporate gifts and events. Hand-poured in Hyderabad, delivered across India. Bulk orders from 25 pieces.",
  },
  {
    slug: "valentines-day-candle-gifts",
    published: false,
    heading: "Valentine's Day candle gifts",
    intro:
      "Wax flower candles, little bouquets and teddy candles, hand-poured in Hyderabad. Delivered anywhere in India.",
    productIds: [],
    showAllProducts: false,
    questions: [
      {
        question: "Will it arrive before Valentine's Day?",
        answer: "[CONFIRM: your last order date for delivery before 14 February.]",
      },
      {
        question: "Can I add a note?",
        answer: "[CONFIRM: do you add a gift note or message card?]",
      },
    ],
    whatsappText: "Hello BeaulaKrafts, I have a question about a Valentine's Day gift.",
    seoTitle: "Valentine's Day Candle Gifts | BeaulaKrafts",
    seoDescription:
      "Handmade soy candles with wax flowers, bouquets and teddies for Valentine's Day. Hand-poured in Hyderabad, delivered across India.",
  },
];

export class LandingPageError extends Error {
  readonly status = 400;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(source: Record<string, unknown>, key: string, label: string, max: number, required = false) {
  const value = source[key] ?? "";
  if (typeof value !== "string") throw new LandingPageError(`Enter a valid ${label}.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new LandingPageError(`Enter a ${label}.`);
  if (trimmed.length > max) throw new LandingPageError(`Keep the ${label} under ${max} characters.`);
  return trimmed;
}

function parsePage(raw: unknown, index: number): LandingPage {
  const source = record(raw);
  const where = `page ${index + 1}`;
  const slug = text(source, "slug", `web address for ${where}`, 60, true).toLowerCase();
  if (!SLUG.test(slug) || slug.length < 3 || RESERVED_SLUGS.has(slug)) {
    throw new LandingPageError(`Use small letters, numbers and dashes for the web address of ${where}, like return-gifts.`);
  }
  const productIds = source.productIds ?? [];
  if (!Array.isArray(productIds) || productIds.length > MAX_LANDING_PRODUCTS
    || productIds.some((id) => typeof id !== "string" || !UUID.test(id))) {
    throw new LandingPageError(`Choose up to ${MAX_LANDING_PRODUCTS} products for ${where}.`);
  }
  const questions = source.questions ?? [];
  if (!Array.isArray(questions) || questions.length > MAX_LANDING_QUESTIONS) {
    throw new LandingPageError(`Keep ${where} to ${MAX_LANDING_QUESTIONS} questions.`);
  }
  return {
    slug,
    published: source.published === true,
    heading: text(source, "heading", `heading for ${where}`, 80, true),
    intro: text(source, "intro", `intro for ${where}`, 600),
    productIds: [...new Set(productIds as string[])],
    showAllProducts: source.showAllProducts === true,
    questions: questions.map((item, number) => {
      const entry = record(item);
      return {
        question: text(entry, "question", `question ${number + 1} on ${where}`, 120, true),
        answer: text(entry, "answer", `answer ${number + 1} on ${where}`, 500, true),
      };
    }),
    whatsappText: text(source, "whatsappText", `WhatsApp message for ${where}`, 300),
    seoTitle: text(source, "seoTitle", `search title for ${where}`, 70),
    seoDescription: text(source, "seoDescription", `search description for ${where}`, 160),
  };
}

// Checks what the admin sends before it is saved.
export function parseLandingPages(body: unknown): LandingPage[] {
  const pages = record(body).pages;
  if (!Array.isArray(pages) || pages.length > MAX_LANDING_PAGES) {
    throw new LandingPageError(`Keep to ${MAX_LANDING_PAGES} landing pages.`);
  }
  const parsed = pages.map(parsePage);
  if (new Set(parsed.map((page) => page.slug)).size !== parsed.length) {
    throw new LandingPageError("Two pages have the same web address. Give each its own.");
  }
  const unfinished = parsed.find((page) => page.published && hasConfirmNotes(page));
  if (unfinished) {
    throw new LandingPageError(`"${unfinished.heading}" still has a [CONFIRM] note. Fill it in before publishing.`);
  }
  return parsed;
}

// What is saved, or the starting drafts when nothing has been saved yet.
export function mergeStoredLandingPages(stored: unknown): LandingPage[] {
  if (!stored) return DEFAULT_LANDING_PAGES;
  try {
    return parseLandingPages(stored);
  } catch {
    return DEFAULT_LANDING_PAGES;
  }
}

// A [CONFIRM] note is for the owner, so a page that still has one can't be published.
export function hasConfirmNotes(page: LandingPage) {
  return [page.heading, page.intro, page.whatsappText, page.seoTitle, page.seoDescription,
    ...page.questions.flatMap(({ question, answer }) => [question, answer])]
    .some((value) => value.includes("[CONFIRM"));
}
