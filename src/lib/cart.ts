import { formatSplit, parseSplit, setColour, splitTotal } from "./colours.ts";

export type CartCustomisation = {
  fragrance?: string;
  colour?: string;
  personalisedLabels?: string;
  packaging?: string;
  customQuantities?: string;
};

export type CartItem = {
  productId: string;
  quantity: number;
  name: string;
  slug: string;
  price: string;
  imageUrl: string | null;
  customisation?: CartCustomisation;
};

export const CART_STORAGE_KEY = "beaulakrafts-cart";
const STOCK_VALIDATION_TIMEOUT_MS = 10_000;
const pendingProducts = new Set<string>();
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CartState = {
  items: CartItem[];
  integrity: "invalid-entries" | "unreadable" | "unavailable" | null;
};

function isCartItem(value: unknown): value is CartItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.productId === "string" &&
    uuidPattern.test(item.productId) &&
    typeof item.quantity === "number" &&
    Number.isSafeInteger(item.quantity) &&
    item.quantity > 0 && item.quantity <= 2_147_483_647 &&
    typeof item.name === "string" &&
    typeof item.slug === "string" &&
    typeof item.price === "string" &&
    (typeof item.imageUrl === "string" || item.imageUrl === null)
  );
}

export function readCartState(): CartState {
  if (typeof window === "undefined") return { items: [], integrity: null };
  let stored: string | null;
  try {
    stored = window.localStorage.getItem(CART_STORAGE_KEY);
  } catch {
    return { items: [], integrity: "unavailable" };
  }
  if (stored === null) return { items: [], integrity: null };
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return { items: [], integrity: "unreadable" };
    const items = parsed.filter(isCartItem);
    return { items, integrity: items.length === parsed.length ? null : "invalid-entries" };
  } catch {
    return { items: [], integrity: "unreadable" };
  }
}

export function readCart(): CartItem[] {
  return readCartState().items;
}

export function writeCart(items: CartItem[]) {
  if (typeof window === "undefined") return;
  if (readCartState().integrity) {
    throw new Error("Your cart contains invalid data. Review it in your cart before making changes.");
  }
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event("beaulakrafts-cart-change"));
}

export function repairCart(): CartState {
  const state = readCartState();
  if (state.integrity === "unavailable") {
    throw new Error("Cart storage is unavailable. Enable browser storage and try again.");
  }
  if (state.integrity) {
    window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.items));
    window.dispatchEvent(new Event("beaulakrafts-cart-change"));
  }
  return readCartState();
}

async function validateQuantity(productId: string, quantity: number) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error("Choose a valid quantity.");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), STOCK_VALIDATION_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch("/api/public/cart-products", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, quantity }),
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) {
        throw new Error("Checking availability timed out. Please try again.");
      }
      throw new Error("Current product availability could not be checked. Please try again.");
    }
    if (!response.ok) {
      let message = "Current product availability could not be checked.";
      try {
        const body: unknown = await response.json();
        if (
          body &&
          typeof body === "object" &&
          "error" in body &&
          typeof body.error === "string"
        ) {
          message = body.error;
        }
      } catch {
        if (controller.signal.aborted) {
          throw new Error("Checking availability timed out. Please try again.");
        }
      }
      throw new Error(`${message} Please try again.`);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function withProductUpdate<T>(
  productId: string,
  update: () => Promise<T>,
): Promise<T> {
  if (pendingProducts.has(productId)) {
    throw new Error("A cart update is already in progress. Please try again.");
  }
  pendingProducts.add(productId);
  try {
    return await update();
  } finally {
    pendingProducts.delete(productId);
  }
}

function findCartItem(items: CartItem[], productId: string) {
  const matches = items.filter((item) => item.productId === productId);
  if (matches.length > 1) {
    throw new Error("Your cart contains duplicate products. Remove the product and try again.");
  }
  return matches[0];
}

export async function addCartItem(
  item: Omit<CartItem, "quantity">,
  quantity: number,
  colour?: string,
): Promise<CartItem[]> {
  return withProductUpdate(item.productId, async () => {
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error("Choose a valid quantity.");
    }
    const original = readCart();
    const previous = findCartItem(original, item.productId);
    if (!previous && original.length >= 100) {
      throw new Error("Your cart can contain up to 100 products.");
    }
    const total = (previous?.quantity ?? 0) + quantity;
    await validateQuantity(item.productId, total);

    const current = readCart();
    const existing = findCartItem(current, item.productId);
    if ((existing?.quantity ?? 0) !== (previous?.quantity ?? 0)) {
      throw new Error("Your cart changed. Please try again.");
    }
    if (!existing && current.length >= 100) {
      throw new Error("Your cart can contain up to 100 products.");
    }
    const split = parseSplit(existing?.customisation?.colour);
    const chosen = colour
      ? { customisation: {
          ...existing?.customisation,
          colour: formatSplit(setColour(
            split, colour, (split.find((entry) => entry.colour === colour)?.count ?? 0) + quantity,
          )),
        } }
      : {};
    const next = existing
      ? current.map((entry) =>
          entry.productId === item.productId
            ? { ...entry, ...item, ...chosen, quantity: total }
            : entry,
        )
      : [...current, { ...item, ...chosen, quantity: total }];
    writeCart(next);
    return next;
  });
}

export async function setCartItemQuantity(
  productId: string,
  quantity: number,
): Promise<CartItem[]> {
  return withProductUpdate(productId, async () => {
    const previous = findCartItem(readCart(), productId);
    if (!previous) throw new Error("This product is no longer in your cart.");
    await validateQuantity(productId, quantity);

    const current = readCart();
    const existing = findCartItem(current, productId);
    if (!existing || existing.quantity !== previous.quantity) {
      throw new Error("Your cart changed. Please try again.");
    }

    const next = current.map((item) =>
      item.productId === productId ? { ...item, quantity } : item,
    );
    writeCart(next);
    return next;
  });
}

// For a product with colours, the quantity is always the sum of its colours.
export async function setCartItemColour(
  productId: string,
  colour: string,
  count: number,
): Promise<CartItem[]> {
  return withProductUpdate(productId, async () => {
    const previous = findCartItem(readCart(), productId);
    if (!previous) throw new Error("This product is no longer in your cart.");
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("Choose a valid quantity.");
    const split = setColour(parseSplit(previous.customisation?.colour), colour, count);
    const quantity = splitTotal(split);
    if (quantity < 1) throw new Error("Keep at least one, or remove the product.");
    const text = formatSplit(split);
    await validateQuantity(productId, quantity);

    const current = readCart();
    const existing = findCartItem(current, productId);
    if (
      !existing || existing.quantity !== previous.quantity ||
      existing.customisation?.colour !== previous.customisation?.colour
    ) {
      throw new Error("Your cart changed. Please try again.");
    }
    const next = current.map((item) =>
      item.productId === productId
        ? { ...item, quantity, customisation: { ...item.customisation, colour: text } }
        : item,
    );
    writeCart(next);
    return next;
  });
}

export function setCartItemCustomisation(
  productId: string,
  key: keyof CartCustomisation,
  value: string,
): CartItem[] {
  const items = readCart();
  const item = findCartItem(items, productId);
  if (!item) throw new Error("This product is no longer in your cart.");
  const customisation = { ...item.customisation };
  if (value) customisation[key] = value;
  else delete customisation[key];
  const next = items.map((entry) =>
    entry.productId === productId ? { ...entry, customisation } : entry,
  );
  writeCart(next);
  return next;
}

export function clearCartItemCustomisation(productId: string): CartItem[] {
  const items = readCart();
  if (!findCartItem(items, productId)) {
    throw new Error("This product is no longer in your cart.");
  }
  const next = items.map((item) =>
    item.productId === productId ? { ...item, customisation: {} } : item,
  );
  writeCart(next);
  return next;
}

