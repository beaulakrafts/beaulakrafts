// Saved items ("wishlist") are kept in this browser only, like the cart.
export const WISHLIST_STORAGE_KEY = "beaulakrafts-saved";
export const WISHLIST_CHANGE_EVENT = "beaulakrafts-saved-change";
export const MAX_SAVED_ITEMS = 50;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Newest first. Anything unreadable is ignored rather than breaking the page.
export function parseSaved(stored: string | null): string[] {
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    const ids = parsed
      .filter((id): id is string => typeof id === "string" && uuidPattern.test(id))
      .map((id) => id.toLowerCase());
    return [...new Set(ids)].slice(0, MAX_SAVED_ITEMS);
  } catch {
    return [];
  }
}

// Adds the product to the front, or takes it out if it is already saved.
export function toggleSaved(ids: string[], productId: string): string[] {
  const id = productId.toLowerCase();
  if (ids.includes(id)) return ids.filter((item) => item !== id);
  return [id, ...ids].slice(0, MAX_SAVED_ITEMS);
}

export function readSavedRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(WISHLIST_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeSaved(ids: string[]) {
  try {
    window.localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Storage is full or blocked; the heart simply does not stay filled.
  }
  window.dispatchEvent(new Event(WISHLIST_CHANGE_EVENT));
}
