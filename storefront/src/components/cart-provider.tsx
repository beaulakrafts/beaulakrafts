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
  addCartItem,
  readCart,
  setCartItemQuantity,
  writeCart,
  type CartItem,
} from "@/lib/cart";

type CartContextValue = {
  items: CartItem[];
  itemCount: number;
  hydrated: boolean;
  addItem: (item: Omit<CartItem, "quantity">, quantity: number) => Promise<void>;
  updateQuantity: (productId: string, quantity: number) => Promise<void>;
  reconcileStock: (products: { id: string; availableQuantity: number }[]) => void;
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
    async (item: Omit<CartItem, "quantity">, quantity: number) => {
      await addCartItem(item, quantity);
      setItems(readCart());
    },
    [],
  );

  const updateQuantity = useCallback(
    async (productId: string, quantity: number) => {
      await setCartItemQuantity(productId, quantity);
      setItems(readCart());
    },
    [],
  );

  const reconcileStock = useCallback(
    (products: { id: string; availableQuantity: number }[]) => {
      const availableById = new Map(
        products.map((product) => [product.id, product.availableQuantity]),
      );
      let changed = false;
      const next = readCart().map((item) => {
        const available = availableById.get(item.productId);
        if (available !== undefined && available > 0 && item.quantity > available) {
          changed = true;
          return { ...item, quantity: available };
        }
        return item;
      });
      if (changed) commit(next);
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
      reconcileStock,
      removeItem,
      clearCart,
    }),
    [
      items,
      hydrated,
      addItem,
      updateQuantity,
      reconcileStock,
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
