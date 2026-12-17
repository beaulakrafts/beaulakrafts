"use client";

import Image from "next/image";
import { ProductArt } from "@/components/product-art";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCart } from "@/components/cart-provider";
import type { PublicProduct } from "@/lib/public-catalog";
import { checkoutLineTotal, checkoutUnitPricing } from "@/lib/checkout-validation";
import { formatPrice } from "@/lib/format-price";
import { parseSplit, splitProblem, splitTotal } from "@/lib/colours";
import { ORDER_PHONE_DISPLAY, ORDER_PHONE_HREF, whatsAppOrderUrl } from "@/lib/order-contact";

function CartQuantityControl({
  productId,
  name,
  quantity,
  minimum,
  maximum,
  updateQuantity,
  refreshStock,
}: {
  productId: string;
  name: string;
  quantity: number;
  minimum: number;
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
      ? Math.min(maximum, Math.max(minimum, Math.floor(parsed)))
      : minimum;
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
          disabled={normalize(draft ?? String(quantity)) <= minimum}
          onClick={() => submit(String(normalize(draft ?? String(quantity)) - 1))}
          type="button"
        >
          −
        </button>
        <input
          id={`cart-quantity-${productId}`}
          max={maximum}
          min={minimum}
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
          onClick={() => {
            const current = Number(draft ?? quantity);
            submit(String(current < minimum ? minimum : normalize(String(current)) + 1));
          }}
          type="button"
        >
          +
        </button>
      </div>
      <span className="cart-item-limit">
        {minimum > 1 ? `Minimum order ${minimum}. ` : ""}{maximum} in stock.
      </span>
      {pending ? <span role="status">Checking availability…</span> : null}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}

// One row per colour. The product's quantity is the sum of the rows.
function CartColourControl({
  colours, maximum, name, productId, quantity, refreshStock, selection, updateColour,
}: {
  colours: string[];
  maximum: number;
  name: string;
  productId: string;
  quantity: number;
  refreshStock: () => void;
  selection: string | undefined;
  updateColour: (productId: string, colour: string, count: number) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const split = parseSplit(selection);
  const total = splitTotal(split);
  const needsChoice = splitProblem(colours, selection, quantity) !== "";
  // A colour that is no longer sold stays listed until it is taken off.
  const rows = [...colours, ...split.map(({ colour }) => colour).filter((colour) => !colours.includes(colour))];

  async function change(colour: string, count: number) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await updateColour(productId, colour, count);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The colour could not be changed.");
      refreshStock();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="cart-item-controls cart-colours">
      {rows.map((colour) => {
        const count = split.find((entry) => entry.colour === colour)?.count ?? 0;
        return (
          <div className="cart-colour" key={colour}>
            <span>{colour}</span>
            <div className="cart-stepper">
              <button
                aria-label={`Fewer ${colour}: ${name}`}
                disabled={pending || count === 0}
                onClick={() => change(colour, count - 1)}
                type="button"
              >
                −
              </button>
              <output aria-label={`${colour} quantity`}>{count}</output>
              <button
                aria-label={`More ${colour}: ${name}`}
                disabled={pending || total >= maximum || !colours.includes(colour)}
                onClick={() => change(colour, count + 1)}
                type="button"
              >
                +
              </button>
            </div>
          </div>
        );
      })}
      <span className="cart-item-limit">{maximum} in stock.</span>
      {pending ? <span role="status">Checking availability…</span> : null}
      {error || needsChoice ? <p role="alert">{error || "Please choose a colour for each piece."}</p> : null}
    </div>
  );
}

export function CartPage({ deliveryFee, onlineCheckout = false }: { deliveryFee: string; onlineCheckout?: boolean }) {
  const {
    items,
    hydrated,
    integrity,
    repair,
    updateQuantity,
    updateColour,
    reconcileStock,
    removeItem,
  } = useCart();
  const [currentProducts, setCurrentProducts] = useState<PublicProduct[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [hasLoadedProducts, setHasLoadedProducts] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [repairError, setRepairError] = useState("");

  useEffect(() => {
    if (!hydrated || integrity || items.length > 100) return;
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
          for (const product of products) {
            const item = items.find((entry) => entry.productId.toLowerCase() === product.id.toLowerCase());
            if (item) checkoutUnitPricing(product, item.quantity);
          }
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
  }, [hydrated, integrity, items, reconcileStock, refreshKey]);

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
        const line = checkoutLineTotal(checkoutUnitPricing(product, item.quantity).unitPrice, item.quantity);
        return total + BigInt(line.replace(".", ""));
      }, BigInt(0)),
    [items, productsById],
  );
  const subtotalText = formatPrice(
    `${subtotal / BigInt(100)}.${String(subtotal % BigInt(100)).padStart(2, "0")}`,
  );
  const orderLines = items
    .filter((item) => {
      const product = productsById.get(item.productId);
      return product && product.inStock && item.quantity <= product.availableQuantity;
    })
    .map((item) => ({
      name: item.name,
      quantity: item.quantity,
      details: [
        item.customisation?.fragrance && `Fragrance: ${item.customisation.fragrance}`,
        item.customisation?.colour && `Colour: ${item.customisation.colour}`,
        item.customisation?.personalisedLabels && `Label: ${item.customisation.personalisedLabels}`,
        item.customisation?.packaging && `Packaging: ${item.customisation.packaging}`,
        item.customisation?.customQuantities && `Quantities: ${item.customisation.customQuantities}`,
      ].filter((detail): detail is string => Boolean(detail)),
    }));

  return (
    <main className="cart-page">
      <header className="cart-heading">
        <p className="eyebrow">Your selection</p>
        <h1 className="serif">Shopping cart</h1>
      </header>

      {!hydrated ? (
        <p className="cart-status" role="status">Loading your cart…</p>
      ) : integrity ? (
        <div className="cart-empty" role="alert">
          <h2>Your cart needs attention</h2>
          <p>
            {integrity === "invalid-entries"
              ? "Some saved cart entries are invalid. Remove those entries to continue; valid products will be kept."
              : integrity === "unreadable"
                ? "The saved cart cannot be read. Reset it to continue; its contents cannot be recovered."
                : "Cart storage is unavailable. Enable browser storage and reload this page."}
          </p>
          {integrity !== "unavailable" && (
            <button type="button" className="button button-dark" onClick={() => {
              try { repair(); setRepairError(""); }
              catch { setRepairError("Your cart could not be repaired. Please try again."); }
            }}>
              {integrity === "unreadable" ? "Reset unreadable cart" : "Remove invalid entries"}
            </button>
          )}
          {repairError && <p role="alert">{repairError}</p>}
        </div>
      ) : items.length > 100 ? (
        <div className="cart-empty">
          <h2>Your cart contains more than 100 products</h2>
          <p>Remove products until 100 or fewer remain.</p>
          {items.map((item, index) => (
            <p key={`${item.productId}-${index}`}>{item.name}{" "}
              <button type="button" onClick={() => removeItem(item.productId)}>Remove</button>
            </p>
          ))}
        </div>
      ) : (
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
              const unavailable = !product || !product.inStock ||
                product.availableQuantity < product.minimumOrderQuantity;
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
                      <ProductArt caption={false} hint={item.name} sizes="120px" />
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
                        {product && product.inStock
                          ? `Only ${product.availableQuantity} available; minimum order is ${product.minimumOrderQuantity}.`
                          : "Unavailable — this product is no longer available to purchase."}
                      </p>
                    ) : (
                      <p className="cart-item-price">
                        {formatPrice(checkoutUnitPricing(product!, item.quantity).unitPrice)}
                      </p>
                    )}
                    {!cannotPurchase && product!.colours.length > 0 ? (
                      <CartColourControl
                        colours={product!.colours}
                        maximum={maximum}
                        name={item.name}
                        productId={item.productId}
                        quantity={item.quantity}
                        refreshStock={() => setRefreshKey((current) => current + 1)}
                        selection={item.customisation?.colour}
                        updateColour={updateColour}
                      />
                    ) : !cannotPurchase ? (
                      <CartQuantityControl
                        maximum={maximum}
                        minimum={product!.minimumOrderQuantity}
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
            <p className="cart-summary-total">{subtotalText}</p>
            {onlineCheckout ? (
              <>
                <span className="cart-summary-note">
                  {Number(deliveryFee) > 0
                    ? `Flat ${formatPrice(deliveryFee)} delivery per order, anywhere in India.`
                    : "Free delivery anywhere in India."}
                </span>
                <p className="cart-summary-action">
                  <Link className="button button-dark" href="/checkout">Proceed to checkout</Link>
                </p>
                <span className="cart-summary-alt">
                  Questions?{" "}
                  <a href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">
                    Ask us on WhatsApp
                  </a>
                </span>
              </>
            ) : (
              <>
                <span className="cart-summary-note">
                  Send us your order on WhatsApp and we will confirm availability, shipping and payment.
                </span>
                <p className="cart-summary-action">
                  <a
                    className="button button-dark"
                    href={whatsAppOrderUrl(orderLines, subtotalText)}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    Order on WhatsApp
                  </a>
                </p>
              </>
            )}
            <span className="cart-summary-alt">
              Or call us on <a href={ORDER_PHONE_HREF}>{ORDER_PHONE_DISPLAY}</a>
            </span>
          </aside>
        </div>
      ))}
    </main>
  );
}
