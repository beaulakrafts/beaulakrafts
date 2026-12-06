"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useCart } from "@/components/cart-provider";
import type { PublicProduct } from "@/lib/public-catalog";

function formatPrice(price: string | number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(typeof price === "string" ? Number(price) : price);
}

export function CartPage() {
  const {
    items,
    hydrated,
    updateQuantity,
    removeItem,
  } = useCart();
  const [currentProducts, setCurrentProducts] = useState<PublicProduct[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");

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
          const productsById = new Map(
              products.map((product) => [product.id, product]),
          );
          for (const item of items) {
              const product = productsById.get(item.productId);
              if (!product) continue;
              const minimum = Math.max(1, product.minimumOrderQuantity);
              const maximum = Math.max(0, product.availableQuantity);
              if (maximum < minimum) continue;
              const quantity = Math.min(
                maximum,
                Math.max(minimum, item.quantity),
              );
              if (quantity !== item.quantity) {
                updateQuantity(item.productId, quantity);
              }
          }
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
  }, [hydrated, items, updateQuantity]);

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
          product.availableQuantity < product.minimumOrderQuantity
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
      ) : loadError ? (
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
            {items.map((item) => {
              const product = productsById.get(item.productId);
              const unavailable = !product || !product.inStock;
              const minimum = product
                ? Math.max(1, product.minimumOrderQuantity)
                : 1;
              const maximum = product
                ? Math.max(0, product.availableQuantity)
                : 0;
              const cannotPurchase =
                unavailable ||
                (product !== undefined &&
                  product.availableQuantity < product.minimumOrderQuantity);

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
                      <div className="cart-item-controls">
                        <label
                          htmlFor={`cart-quantity-${item.productId}`}
                        >
                          Quantity
                        </label>
                        <div className="cart-stepper">
                          <button
                            aria-label={`Decrease ${item.name} quantity`}
                            disabled={item.quantity <= minimum}
                            onClick={() =>
                              updateQuantity(
                                item.productId,
                                Math.max(minimum, item.quantity - 1),
                              )
                            }
                            type="button"
                          >
                            −
                          </button>
                          <input
                            id={`cart-quantity-${item.productId}`}
                            max={maximum}
                            min={minimum}
                            onChange={(event) => {
                              const requested =
                                Number.parseInt(event.target.value, 10) ||
                                minimum;
                              updateQuantity(
                                item.productId,
                                Math.min(maximum, Math.max(minimum, requested)),
                              );
                            }}
                            step={1}
                            type="number"
                            value={item.quantity}
                          />
                          <button
                            aria-label={`Increase ${item.name} quantity`}
                            disabled={item.quantity >= maximum}
                            onClick={() =>
                              updateQuantity(
                                item.productId,
                                Math.min(maximum, item.quantity + 1),
                              )
                            }
                            type="button"
                          >
                            +
                          </button>
                        </div>
                        <span className="cart-item-limit">
                          {maximum} available
                        </span>
                      </div>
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
          </aside>
        </div>
      )}
    </main>
  );
}
