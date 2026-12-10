export type CartItem = {
  productId: string;
  quantity: number;
  name: string;
  slug: string;
  price: string;
  imageUrl: string | null;
};

export const CART_STORAGE_KEY = "beaulakrafts-cart";
const STOCK_VALIDATION_TIMEOUT_MS = 10_000;
const pendingProducts = new Set<string>();

function isCartItem(value: unknown): value is CartItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.productId === "string" &&
    typeof item.quantity === "number" &&
    Number.isSafeInteger(item.quantity) &&
    item.quantity > 0 &&
    typeof item.name === "string" &&
    typeof item.slug === "string" &&
    typeof item.price === "string" &&
    (typeof item.imageUrl === "string" || item.imageUrl === null)
  );
}

export function readCart(): CartItem[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isCartItem).slice(0, 100);
  } catch {
    return [];
  }
}

export function writeCart(items: CartItem[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event("beaulakrafts-cart-change"));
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
    const next = existing
      ? current.map((entry) =>
          entry.productId === item.productId
            ? { ...entry, ...item, quantity: total }
            : entry,
        )
      : [...current, { ...item, quantity: total }];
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

