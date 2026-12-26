// The shop's top menu. The owner edits it in admin, Menu; until something is
// saved there, the menu is Shop and the first four categories with products.
import { ContentValidationError, flag, isSafeLink, record, text } from "./content-validation.ts";

export const MENU_CONTENT_KEY = "storefront-menu";
export const MAX_MENU_ITEMS = 10;
// More than this does not fit on one line on wide screens.
export const MAX_VISIBLE_MENU_ITEMS = 6;
export const MAX_MENU_CHILDREN = 8;
export const MENU_LABEL_MAX = 30;

export const MENU_PAGES = [
  { id: "home", label: "Home", href: "/" },
  { id: "shop", label: "Shop", href: "/shop" },
  { id: "our-story", label: "Our Story", href: "/our-story" },
  { id: "track-order", label: "Track Order", href: "/track-order" },
  { id: "account", label: "Your Account", href: "/account" },
] as const;

export const MENU_KINDS = { category: "Category", page: "Shop page", link: "Own link" } as const;
export type MenuKind = keyof typeof MENU_KINDS;

// target is a category id, a page id from MENU_PAGES, or a link address.
// An empty label uses the category's or page's own name.
export type MenuItem = { kind: MenuKind; target: string; label: string; hidden: boolean; children: MenuItem[] };
export type MenuContent = { items: MenuItem[] };

// What the storefront draws.
export type MenuLink = { label: string; href: string; external: boolean; children: MenuLink[] };
type Category = { id: string; name: string; slug: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseItem(value: unknown, label: string, topLevel: boolean): MenuItem {
  const item = record(value, label);
  const kind = item.kind;
  if (kind !== "category" && kind !== "page" && kind !== "link") {
    throw new ContentValidationError(`${label}: choose a category, a shop page or your own link.`);
  }
  const target = text(item, "target", `${label} link`, 200, true);
  if (kind === "category" && !UUID.test(target)) {
    throw new ContentValidationError(`${label}: choose a category.`);
  }
  if (kind === "page" && !MENU_PAGES.some((page) => page.id === target)) {
    throw new ContentValidationError(`${label}: choose a shop page.`);
  }
  if (kind === "link" && (!isSafeLink(target) || target.startsWith("#"))) {
    throw new ContentValidationError(`${label}: the link must start with / or https://.`);
  }
  const name = text(item, "label", `${label} name`, MENU_LABEL_MAX, kind === "link");
  const hidden = flag(item, "hidden", label);
  const rawChildren = item.children ?? [];
  if (!Array.isArray(rawChildren)) throw new ContentValidationError(`${label} is invalid.`);
  if (!topLevel && rawChildren.length) {
    throw new ContentValidationError(`${label}: sub-items cannot have their own sub-items.`);
  }
  if (rawChildren.length > MAX_MENU_CHILDREN) {
    throw new ContentValidationError(`${label}: use at most ${MAX_MENU_CHILDREN} sub-items.`);
  }
  const children = rawChildren.map((child, index) => parseItem(child, `${label}, sub-item ${index + 1}`, false));
  return { kind, target, label: name, hidden, children };
}

export function parseMenuContent(value: unknown): MenuContent {
  const raw = record(value, "Menu").items;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ContentValidationError("Keep at least one item in the menu.");
  }
  if (raw.length > MAX_MENU_ITEMS) {
    throw new ContentValidationError(`Use at most ${MAX_MENU_ITEMS} items in the menu.`);
  }
  const items = raw.map((item, index) => parseItem(item, `Menu item ${index + 1}`, true));
  if (items.filter((item) => !item.hidden).length > MAX_VISIBLE_MENU_ITEMS) {
    throw new ContentValidationError(
      `Show at most ${MAX_VISIBLE_MENU_ITEMS} items, so the menu fits on one line. Hide or remove the others.`,
    );
  }
  return { items };
}

// The menu as it is before anything is saved.
export function automaticMenu(categories: Category[]): MenuContent {
  return {
    items: [
      { kind: "page", target: "shop", label: "", hidden: false, children: [] },
      ...categories.slice(0, 4).map((category): MenuItem => (
        { kind: "category", target: category.id, label: "", hidden: false, children: [] }
      )),
    ],
  };
}

// Hidden items, and categories with nothing to buy, are left out.
function resolveItem(item: MenuItem, categories: Map<string, Category>): MenuLink | null {
  if (item.hidden) return null;
  let href: string;
  let name: string;
  if (item.kind === "category") {
    const category = categories.get(item.target);
    if (!category) return null;
    href = `/category/${category.slug}`;
    name = category.name;
  } else if (item.kind === "page") {
    const page = MENU_PAGES.find(({ id }) => id === item.target);
    if (!page) return null;
    href = page.href;
    name = page.label;
  } else {
    href = item.target;
    name = item.label;
  }
  const children = item.children
    .map((child) => resolveItem(child, categories))
    .filter((child): child is MenuLink => child !== null);
  return { label: item.label || name, href, external: href.startsWith("https://"), children };
}

export function resolveMenu(content: MenuContent | null, categories: Category[]): MenuLink[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  return (content ?? automaticMenu(categories)).items
    .map((item) => resolveItem(item, byId))
    .filter((link): link is MenuLink => link !== null);
}

type Queryable = { query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

// null when nothing has been saved, so the automatic menu is used.
export async function readMenuContent(client: Queryable): Promise<MenuContent | null> {
  try {
    const result = await client.query(
      "SELECT content FROM website_content WHERE content_key = $1 AND publication_status = 'published'",
      [MENU_CONTENT_KEY],
    );
    return result.rows.length ? parseMenuContent(result.rows[0].content) : null;
  } catch (error) {
    console.error("The saved menu could not be used, so the automatic menu was.",
      { reason: error instanceof Error ? error.message : "unknown" });
    return null;
  }
}
