export type CartItem = {
  productId: string;
  quantity: number;
  name: string;
  slug: string;
  price: string;
  imageUrl: string | null;
};

export const CART_STORAGE_KEY = "beaulakrafts-cart";

function isCartItem(value: unknown): value is CartItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.productId === "string" &&
    typeof item.quantity === "number" &&
    Number.isInteger(item.quantity) &&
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

