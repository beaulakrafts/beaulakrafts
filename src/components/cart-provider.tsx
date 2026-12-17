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
  clearCartItemCustomisation,
  readCart,
  readCartState,
  repairCart,
  setCartItemColour,
  setCartItemCustomisation,
  setCartItemQuantity,
  writeCart,
  type CartCustomisation,
  type CartItem,
  type CartState,
} from "@/lib/cart";

type CartContextValue = {
  items: CartItem[];
  itemCount: number;
  hydrated: boolean;
  integrity: CartState["integrity"];
  repair: () => void;
  addItem: (item: Omit<CartItem, "quantity">, quantity: number, colour?: string) => Promise<void>;
  updateColour: (productId: string, colour: string, count: number) => Promise<void>;
  updateQuantity: (productId: string, quantity: number) => Promise<void>;
  updateCustomisation: (productId: string, key: keyof CartCustomisation, value: string) => void;
  clearCustomisation: (productId: string) => void;
  reconcileStock: (products: { id: string; availableQuantity: number; minimumOrderQuantity: number }[]) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartState>({ items: [], integrity: null });
  const { items, integrity } = cart;
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const sync = () => setCart(readCartState());
    const hydrate = window.setTimeout(() => {
      sync();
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
    writeCart(nextItems);
    setCart(readCartState());
  }, []);

  const addItem = useCallback(
    async (item: Omit<CartItem, "quantity">, quantity: number, colour?: string) => {
      await addCartItem(item, quantity, colour);
      setCart(readCartState());
    },
    [],
  );

  const updateQuantity = useCallback(
    async (productId: string, quantity: number) => {
      await setCartItemQuantity(productId, quantity);
      setCart(readCartState());
    },
    [],
  );

  const updateColour = useCallback(
    async (productId: string, colour: string, count: number) => {
      await setCartItemColour(productId, colour, count);
      setCart(readCartState());
    },
    [],
  );

  const updateCustomisation = useCallback(
    (productId: string, key: keyof CartCustomisation, value: string) => {
      setCartItemCustomisation(productId, key, value);
      setCart(readCartState());
    },
    [],
  );

  const clearCustomisation = useCallback((productId: string) => {
    clearCartItemCustomisation(productId);
    setCart(readCartState());
  }, []);

  const repair = useCallback(() => {
    setCart(repairCart());
  }, []);

  const reconcileStock = useCallback(
    (products: { id: string; availableQuantity: number; minimumOrderQuantity: number }[]) => {
      if (readCartState().integrity) return;
      const availableById = new Map(
        products.map((product) => [product.id, product]),
      );
      let changed = false;
      const next = readCart().map((item) => {
        const product = availableById.get(item.productId);
        const available = product?.availableQuantity;
        if (product && available !== undefined && available >= product.minimumOrderQuantity && item.quantity > available) {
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
      integrity,
      repair,
      addItem,
      updateQuantity,
      updateColour,
      updateCustomisation,
      clearCustomisation,
      reconcileStock,
      removeItem,
      clearCart,
    }),
    [
      items,
      hydrated,
      integrity,
      repair,
      addItem,
      updateQuantity,
      updateColour,
      updateCustomisation,
      clearCustomisation,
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
