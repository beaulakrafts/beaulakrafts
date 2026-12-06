"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  readCart,
  writeCart,
  type CartItem,
} from "@/lib/cart";

type CartContextValue = {
  items: CartItem[];
  itemCount: number;
  hydrated: boolean;
  addItem: (item: Omit<CartItem, "quantity">, quantity: number) => void;
  updateQuantity: (productId: string, quantity: number) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const sync = () => setItems(readCart());
    const hydrate = window.setTimeout(() => {
      setItems(readCart());
      setHydrated(true);
    }, 0);
    window.addEventListener("storage", sync);
    window.addEventListener("beaulakrafts-cart-change", sync);
    return () => {
      window.clearTimeout(hydrate);
      window.removeEventListener("storage", sync);
      window.removeEventListener("beaulakrafts-cart-change", sync);
    };
  }, []);

  const commit = useCallback((nextItems: CartItem[]) => {
    setItems(nextItems);
    writeCart(nextItems);
  }, []);

  const addItem = useCallback(
    (item: Omit<CartItem, "quantity">, quantity: number) => {
      if (!Number.isInteger(quantity) || quantity < 1) return;
      const current = readCart();
      const existing = current.find(
        (currentItem) => currentItem.productId === item.productId,
      );
      const nextItems = existing
        ? current.map((currentItem) =>
            currentItem.productId === item.productId
              ? {
                  ...currentItem,
                  ...item,
                  quantity: currentItem.quantity + quantity,
                }
              : currentItem,
          )
        : [...current, { ...item, quantity }];
      commit(nextItems);
    },
    [commit],
  );

  const updateQuantity = useCallback(
    (productId: string, quantity: number) => {
      if (!Number.isInteger(quantity) || quantity < 1) return;
      commit(
        readCart().map((item) =>
          item.productId === productId ? { ...item, quantity } : item,
        ),
      );
    },
    [commit],
  );

  const removeItem = useCallback(
    (productId: string) => {
      commit(readCart().filter((item) => item.productId !== productId));
    },
    [commit],
  );

  const clearCart = useCallback(() => {
    commit([]);
  }, [commit]);

  const value = useMemo(
    () => ({
      items,
      itemCount: items.reduce((total, item) => total + item.quantity, 0),
      hydrated,
      addItem,
      updateQuantity,
      removeItem,
      clearCart,
    }),
    [
      items,
      hydrated,
      addItem,
      updateQuantity,
      removeItem,
      clearCart,
    ],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error("useCart must be used within CartProvider.");
  }
  return context;
}
