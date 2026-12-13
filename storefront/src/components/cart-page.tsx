"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCart } from "@/components/cart-provider";
import type { PublicProduct } from "@/lib/public-catalog";

function formatPrice(price: string | number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(typeof price === "string" ? Number(price) : price);
}

function CartQuantityControl({
  productId,
  name,
  quantity,
  maximum,
  updateQuantity,
  refreshStock,
}: {
  productId: string;
  name: string;
  quantity: number;
  maximum: number;
  updateQuantity: (productId: string, quantity: number) => Promise<void>;
  refreshStock: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const revision = useRef(0);
  const active = useRef<{ quantity: number; revision: number } | null>(null);
  const queued = useRef<{ quantity: number; revision: number } | null>(null);

  function normalize(value: string) {
    const parsed = Number(value);
    return Number.isFinite(parsed)
      ? Math.min(maximum, Math.max(1, Math.floor(parsed)))
      : 1;
  }

  function submit(value: string) {
    const next = normalize(value);
    setDraft(String(next));
    const submission = { quantity: next, revision: revision.current };

    if (active.current) {
      if (active.current.quantity === next) {
        active.current.revision = submission.revision;
        queued.current = null;
      } else {
        queued.current = submission;
      }
      return;
    }
    if (next === quantity) {
      setDraft(null);
      setError("");
      return;
    }

    active.current = submission;
    setPending(true);
    void (async () => {
      let current: typeof submission | null = submission;
      while (current) {
        active.current = current;
        setError("");
        try {
          await updateQuantity(productId, current.quantity);
          if (revision.current === current.revision && !queued.current) {
            setDraft(null);
          }
        } catch (reason) {
          setError(
            reason instanceof Error
              ? reason.message
              : "The quantity could not be updated. Please try again.",
          );
          refreshStock();
        }
        current = queued.current;
        queued.current = null;
      }
      active.current = null;
      setPending(false);
    })();
  }

  return (
    <div className="cart-item-controls">
      <label htmlFor={`cart-quantity-${productId}`}>Quantity</label>
      <div className="cart-stepper">
        <button
          aria-label={`Decrease ${name} quantity`}
          disabled={normalize(draft ?? String(quantity)) <= 1}
          onClick={() => submit(String(normalize(draft ?? String(quantity)) - 1))}
          type="button"
        >
          −
        </button>
        <input
          id={`cart-quantity-${productId}`}
          max={maximum}
          min={1}
          onBlur={(event) => {
            if (draft !== null) submit(event.currentTarget.value);
          }}
          onChange={(event) => {
            revision.current += 1;
            setDraft(event.currentTarget.value);
            setError("");
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          step={1}
          type="number"
          value={draft ?? quantity}
        />
        <button
          aria-label={`Increase ${name} quantity`}
          disabled={normalize(draft ?? String(quantity)) >= maximum}
          onClick={() => submit(String(normalize(draft ?? String(quantity)) + 1))}
          type="button"
        >
          +
        </button>
      </div>
      <span className="cart-item-limit">
        {maximum} available. Press Enter or leave the field to update.
      </span>
      {pending ? <span role="status">Checking availability…</span> : null}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}

export function CartPage() {
  const {
    items,
    hydrated,
    updateQuantity,
    reconcileStock,
    removeItem,
  } = useCart();
  const [currentProducts, setCurrentProducts] = useState<PublicProduct[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [hasLoadedProducts, setHasLoadedProducts] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!hydrated) return;
    if (items.length === 0) {
      return;
    }

    let cancelled = false;
    fetch(
      `/api/public/cart-products?ids=${encodeURIComponent(
        items.map((item) => item.productId).join(","),
      )}`,
      { cache: "no-store" },
    )
      .then(async (response) => {
        const result = (await response.json()) as
          | PublicProduct[]
          | { error?: string };
        if (!response.ok) {
          throw new Error(
            "error" in result
              ? result.error || "Cart products could not be loaded."
              : "Cart products could not be loaded.",
          );
        }
        if (!cancelled) {
          const products = result as PublicProduct[];
          setCurrentProducts(products);
          setHasLoadedProducts(true);
          setLoadError("");
          reconcileStock(products);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Cart products could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, [hydrated, items, reconcileStock, refreshKey]);

  const productsById = useMemo(
    () =>
      new Map(
        currentProducts.map((product) => [product.id, product]),
      ),
    [currentProducts],
  );

  const subtotal = useMemo(
    () =>
      items.reduce((total, item) => {
        const product = productsById.get(item.productId);
        if (
          !product ||
          !product.inStock ||
          item.quantity > product.availableQuantity
        ) {
          return total;
        }
        return total + Number(product.price) * item.quantity;
      }, 0),
    [items, productsById],
  );

  return (
    <main className="cart-page">
      <header className="cart-heading">
        <p className="eyebrow">Your selection</p>
        <h1 className="serif">Shopping cart</h1>
      </header>

      {!hydrated ||
      (items.length > 0 && !loaded && !loadError) ? (
        <p className="cart-status" role="status">
          Loading your cart…
        </p>
      ) : loadError && !hasLoadedProducts ? (
        <div className="cart-empty" role="alert">
          <p>{loadError}</p>
          <Link className="button button-dark" href="/shop">
            Continue shopping
          </Link>
        </div>
      ) : items.length === 0 ? (
        <div className="cart-empty">
          <h2>Your cart is empty</h2>
          <p>Add a product to begin your selection.</p>
          <Link className="button button-dark" href="/shop">
            Continue shopping
          </Link>
        </div>
      ) : (
        <div className="cart-layout">
          <section aria-label="Cart items" className="cart-items">
            {loadError ? <p role="alert">{loadError} Please try again.</p> : null}
            {items.map((item) => {
              const product = productsById.get(item.productId);
              const unavailable = !product || !product.inStock;
              const maximum = product
                ? Math.max(0, product.availableQuantity)
                : 0;
              const cannotPurchase = unavailable;

              return (
                <article className="cart-item" key={item.productId}>
                  <div className="cart-item-image">
                    {item.imageUrl ? (
                      <Image
                        alt={item.name}
                        fill
                        sizes="(max-width: 760px) 96px, 120px"
                        src={item.imageUrl}
                        unoptimized
                      />
                    ) : (
                      <span>Image unavailable</span>
                    )}
                  </div>
                  <div className="cart-item-details">
                    {product ? (
                      <Link
                        className="cart-item-name"
                        href={`/product/${product.slug}`}
                      >
                        {item.name}
                      </Link>
                    ) : (
                      <span className="cart-item-name">{item.name}</span>
                    )}
                    {cannotPurchase ? (
                      <p className="cart-item-unavailable" role="status">
                        Unavailable — this product is no longer available to purchase.
                      </p>
                    ) : (
                      <p className="cart-item-price">
                        {formatPrice(product!.price)}
                      </p>
                    )}
                    {!cannotPurchase ? (
                      <CartQuantityControl
                        maximum={maximum}
                        name={item.name}
                        productId={item.productId}
                        quantity={item.quantity}
                        refreshStock={() => setRefreshKey((current) => current + 1)}
                        updateQuantity={updateQuantity}
                      />
                    ) : null}
                  </div>
                  <button
                    className="cart-remove"
                    onClick={() => removeItem(item.productId)}
                    type="button"
                  >
                    Remove
                  </button>
                </article>
              );
            })}
          </section>

          <aside className="cart-summary">
            <h2>Subtotal</h2>
            <p>{formatPrice(subtotal)}</p>
            <span>
              Shipping and taxes are not calculated until checkout.
            </span>
            <p><Link className="button button-dark" href="/checkout">Proceed to checkout</Link></p>
          </aside>
        </div>
      )}
    </main>
  );
}
