"use client";

import Image from "next/image";
import { ProductArt } from "@/components/product-art";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useCart } from "@/components/cart-provider";
import { readCartState, type CartCustomisation } from "@/lib/cart";
import { CheckoutFetchError, fetchCheckoutJson } from "@/lib/checkout-fetch";
import { PAYMENT_SUBMITTED_KEY, payForOrder, PaymentStartError, type PaymentContact } from "@/lib/razorpay-checkout";
import {
  CHECKOUT_ATTEMPT_KEY,
  checkoutFingerprint,
  clearCheckoutAttempt,
  readCheckoutAttempt,
  removePurchasedItems,
  saveCheckoutAttempt,
  withCheckoutLock,
  type CheckoutAttempt,
  type CheckoutItem,
} from "@/lib/checkout-attempt";
import {
  checkoutProductIds,
  checkoutLineTotal,
  checkoutUnitPricing,
  customisationLabels,
  formatCheckoutMoney,
  validateCheckoutCart,
  validateCheckoutDetails,
  type CheckoutErrors,
} from "@/lib/checkout-validation";
import type { PublicProduct } from "@/lib/public-catalog";

const addressFields = [
  ["Line1", "Address line 1"],
  ["Line2", "Address line 2 (optional)"],
  ["City", "City"],
  ["State", "State"],
  ["Pin", "PIN code"],
] as const;

function AddressFields({ prefix, errors }: { prefix: string; errors: CheckoutErrors }) {
  return (
    <div className="checkout-fields">
      {addressFields.map(([suffix, label]) => {
        const name = `${prefix}${suffix}`;
        return (
          <label key={name}>
            {label}
            <input
              aria-describedby={errors[name] ? `${name}-error` : undefined}
              aria-invalid={Boolean(errors[name])}
              id={name}
              autoComplete={suffix === "Pin" ? "postal-code" : "off"}
              inputMode={suffix === "Pin" ? "numeric" : undefined}
              maxLength={suffix === "Pin" ? 6 : 200}
              name={name}
              required={suffix !== "Line2"}
            />
            {errors[name] && <span id={`${name}-error`} className="checkout-error">{errors[name]}</span>}
          </label>
        );
      })}
    </div>
  );
}

export function CheckoutPage({ checkoutEnabled }: { checkoutEnabled: boolean }) {
  const { items, hydrated, integrity, updateCustomisation, clearCustomisation } = useCart();
  const [billingSame, setBillingSame] = useState(true);
  const [errors, setErrors] = useState<CheckoutErrors>({});
  const [serverCartErrors, setServerCartErrors] = useState<string[]>([]);
  const [serverErrorCart, setServerErrorCart] = useState("");
  const [productState, setProductState] = useState<{
    ids: string;
    products: PublicProduct[];
    error: string;
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");
  const [checkedCart, setCheckedCart] = useState("");
  const [validatedLines, setValidatedLines] = useState<{
    productId: string; quantity: number; unitPrice: string; lineTotal: string;
  }[]>([]);
  const [customisationError, setCustomisationError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [summaryMessage, setSummaryMessage] = useState("");
  const [focusRevision, setFocusRevision] = useState(0);
  const [attempt, setAttempt] = useState<CheckoutAttempt | null | "loading" | "unavailable">("loading");
  const [pin, setPin] = useState("");
  const [shipping, setShipping] = useState<{ key: string; amount: string; error: string }>({ key: "", amount: "", error: "" });
  const [shippingRetry, setShippingRetry] = useState(0);
  const [paying, setPaying] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const postController = useRef<AbortController | null>(null);
  const productRevision = useRef(0);
  const mounted = useRef(false);

  const ids = items.map((item) => item.productId).join(",");
  const validIds = Boolean(checkoutProductIds(items));
  const cartKey = JSON.stringify(items.map(({ productId, quantity, customisation }) =>
    ({ productId, quantity, customisation })));
  const shippingKey = /^[1-9]\d{5}$/.test(pin) && validIds && !integrity
    ? `${pin}|${items.map((item) => `${item.productId}:${item.quantity}`).join(",")}` : "";
  const shippingReady = shippingKey !== "" && shipping.key === shippingKey && shipping.amount !== "";
  const shippingError = shippingKey !== "" && shipping.key === shippingKey ? shipping.error : "";
  const confirmed = typeof attempt === "object" && attempt?.state === "confirmed";
  const pendingAttempt = typeof attempt === "object" && attempt?.state === "pending";

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    const sync = () => {
      try {
        const saved = readCheckoutAttempt();
        // Orders saved before delivery was charged at checkout can't be paid here.
        if (saved?.state === "confirmed" && saved.status === "pending_shipping") {
          clearCheckoutAttempt();
          setAttempt(null);
        } else {
          setAttempt(saved);
        }
      }
      catch { setAttempt("unavailable"); }
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === CHECKOUT_ATTEMPT_KEY || event.key === null) sync();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => () => {
    postController.current?.abort();
  }, [cartKey, integrity]);

  useEffect(() => {
    if (focusRevision > 0) summaryRef.current?.focus();
  }, [focusRevision]);

  useEffect(() => {
    if (!hydrated || integrity || !ids || !validIds) return;
    let cancelled = false;
    const controller = new AbortController();
    const revision = ++productRevision.current;
    fetchCheckoutJson(`/api/public/cart-products?ids=${encodeURIComponent(ids)}`, { cache: "no-store" }, controller.signal)
      .then(({ ok, data }) => {
        if (!ok || !Array.isArray(data)) throw new Error("Products could not be loaded.");
        for (const product of data as PublicProduct[]) checkoutUnitPricing(product, 1);
        if (!cancelled && revision === productRevision.current) setProductState({ ids, products: data as PublicProduct[], error: "" });
      })
      .catch((error: unknown) => {
        if (!cancelled && revision === productRevision.current) {
          setProductState({
            ids,
            products: [],
            error: error instanceof CheckoutFetchError
              ? `Loading prices and availability: ${error.message}`
              : "Current prices and availability could not be loaded.",
          });
        }
      });
    return () => { cancelled = true; controller.abort(); };
  }, [hydrated, integrity, ids, validIds, refresh]);

  // Ask Delhivery for the price as soon as the PIN code is complete.
  useEffect(() => {
    if (!checkoutEnabled || !hydrated || !shippingKey) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const [requestedPin, requestedItems] = shippingKey.split("|");
      fetchCheckoutJson("/api/public/checkout/shipping-rate", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ pin: requestedPin, items: requestedItems.split(",").map((entry) => {
          const [productId, quantity] = entry.split(":");
          return { productId, quantity: Number(quantity) };
        }) }),
      }, controller.signal, 20_000).then(({ ok, data }) => {
        const result = data as { amount?: unknown; error?: unknown };
        if (ok && typeof result.amount === "string" && /^\d+\.\d{2}$/.test(result.amount)) {
          setShipping({ key: shippingKey, amount: result.amount, error: "" });
        } else {
          setShipping({ key: shippingKey, amount: "",
            error: typeof result.error === "string" ? result.error : "Delivery could not be calculated." });
        }
      }).catch(() => {
        if (!controller.signal.aborted) {
          setShipping({ key: shippingKey, amount: "", error: "Delivery could not be calculated. Please try again." });
        }
      });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [checkoutEnabled, hydrated, shippingKey, shippingRetry]);

  const loaded = productState?.ids === ids;
  const products = loaded ? productState.products : [];
  const cart = validateCheckoutCart(items, products);
  const byId = new Map(products.map((product) => [product.id.toLowerCase(), product]));

  const grandTotal = shippingReady && cart.subtotal
    ? (BigInt(cart.subtotal.replace(".", "")) + BigInt(shipping.amount.replace(".", ""))).toString()
      .padStart(3, "0").replace(/(\d{2})$/, ".$1")
    : "";

  async function startPayment(token: string, purchased: CheckoutItem[] | undefined, contact?: PaymentContact) {
    setPaying(true);
    setMessage("");
    try {
      if (await payForOrder(token, contact) === "closed") {
        if (mounted.current) setMessage("Payment was not completed. You can try again.");
        return;
      }
      window.sessionStorage.setItem(PAYMENT_SUBMITTED_KEY, token);
      clearCheckoutAttempt();
      // These are full page loads on purpose: the order link carries its token in the hash.
      try {
        if (purchased) removePurchasedItems(purchased);
      } catch {
        // Showing the confirmation matters more than tidying the cart.
      }
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/checkout/order#${token}`);
    } catch (error) {
      // The server closes access once an order is paid, so show its confirmation instead.
      if (error instanceof PaymentStartError && error.status === 403) {
        clearCheckoutAttempt();
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(`/checkout/order#${token}`);
        return;
      }
      if (mounted.current) setMessage(error instanceof Error ? error.message : "Payment could not be started.");
    } finally {
      if (mounted.current) setPaying(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (postController.current) return;
    const form = new FormData(event.currentTarget);
    const details: Record<string, string | boolean> = { billingSame };
    for (const key of ["name", "mobile", "email",
      ...["delivery", "billing"].flatMap((prefix) => addressFields.map(([suffix]) => `${prefix}${suffix}`))]) {
      details[key] = String(form.get(key) ?? "");
    }
    const nextErrors = validateCheckoutDetails(details);
    setErrors(nextErrors);
    setMessage("");
    setCheckedCart("");
    setServerCartErrors([]);
    setServerErrorCart(cartKey);
    setSummaryMessage("");
    const currentCart = readCartState();
    const currentKey = JSON.stringify(currentCart.items.map(({ productId, quantity, customisation }) =>
      ({ productId, quantity, customisation })));
    if (currentCart.integrity || currentKey !== cartKey) {
      setSummaryMessage("Your cart changed or contains invalid data. Return to the cart and review it.");
      setFocusRevision((n) => n + 1);
      return;
    }
    if (Object.keys(nextErrors).length || (!pendingAttempt && cart.errors.length)) {
      setSummaryMessage("Please correct the following before continuing.");
      setFocusRevision((n) => n + 1);
      return;
    }

    if (checkoutEnabled && !pendingAttempt && !shippingReady) {
      setSummaryMessage(shippingError || "Delivery is still being calculated. Check the total, then try again.");
      if (shippingError) setShippingRetry((n) => n + 1);
      setFocusRevision((n) => n + 1);
      return;
    }

    let payable: { token: string; items: CheckoutItem[] } | undefined;
    setChecking(true);
    const controller = new AbortController();
    postController.current = controller;
    ++productRevision.current;
    try {
      const requestItems = items.map(({ productId, quantity, customisation }) =>
        ({ productId, quantity, customisation }));
      const body = JSON.stringify({ details, items: requestItems });
      await withCheckoutLock(async () => {
        const fingerprint = await checkoutFingerprint(body);
        const previous = readCheckoutAttempt();
        if (previous?.state === "confirmed") {
          if (mounted.current) setAttempt(previous);
          return;
        }
        if (previous && previous.fingerprint !== fingerprint) {
          throw new Error("A previous order may have been created. Restore the same details and cart to retry, or contact us before placing another order.");
        }
        if (previous && JSON.stringify(previous.items) !== JSON.stringify(requestItems)) {
          throw new Error("Saved checkout information is inconsistent. Contact us before placing another order.");
        }
        let expectedPrices = previous?.expectedPrices;
        if (!previous) {
          const validation = await fetchCheckoutJson("/api/public/checkout/validate", {
            method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body,
          }, controller.signal);
          if (!mounted.current || controller.signal.aborted) return;
          const result = validation.data as {
            error?: string; detailsErrors?: CheckoutErrors; cartErrors?: string[];
            products?: PublicProduct[]; subtotal?: string | null;
            items?: { productId: string; quantity: number; unitPrice: string; lineTotal: string }[];
          };
          const latestCart = readCartState();
          const latestKey = JSON.stringify(latestCart.items.map(({ productId, quantity, customisation }) =>
            ({ productId, quantity, customisation })));
          if (latestCart.integrity || latestKey !== cartKey) {
            throw new Error("Your cart changed or contains invalid data. Return to the cart and review it.");
          }
          if (result.products) {
            for (const product of result.products) checkoutUnitPricing(product, 1);
            setProductState({ ids, products: result.products, error: "" });
          }
          setErrors(result.detailsErrors ?? {});
          setServerCartErrors(result.cartErrors ?? []);
          if (!validation.ok) {
            throw new Error(result.error ?? "Please review the highlighted details and cart.");
          }
          if (result.subtotal !== cart.subtotal || result.products?.some((product) => {
            const previousProduct = byId.get(product.id.toLowerCase());
            const requested = requestItems.find((item) => item.productId.toLowerCase() === product.id.toLowerCase());
            return !previousProduct || !requested ||
              checkoutUnitPricing(previousProduct, requested.quantity).unitPrice !==
              checkoutUnitPricing(product, requested.quantity).unitPrice;
          })) {
            throw new Error("Prices have changed. Please review the updated subtotal and try again.");
          }
          if (!Array.isArray(result.products) || result.products.length !== requestItems.length) {
            throw new Error("Current prices could not be verified. Please try again.");
          }
          if (!Array.isArray(result.items) || result.items.length !== requestItems.length ||
              result.items.some((line, index) => {
                const requested = requestItems[index];
                const product = result.products?.find((entry) => entry.id.toLowerCase() === requested.productId.toLowerCase());
                const price = product ? checkoutUnitPricing(product, requested.quantity).unitPrice : null;
                return !line || line.productId?.toLowerCase() !== requested.productId.toLowerCase() ||
                  line.quantity !== requested.quantity || !price || line.unitPrice !== price ||
                  line.lineTotal !== checkoutLineTotal(price, requested.quantity);
              })) {
            throw new Error("Current prices could not be verified. Please try again.");
          }
          setValidatedLines(result.items);
          setCheckedCart(cartKey);
          expectedPrices = Object.fromEntries(result.items.map((line) => [line.productId.toLowerCase(), line.unitPrice]));
        }
        if (!checkoutEnabled) {
          setMessage("Checkout is not available yet. No order was placed and your cart is unchanged.");
          return;
        }
        if (controller.signal.aborted) return;
        if (!expectedPrices) throw new Error("Current prices could not be verified. Please try again.");
        const accessToken = previous?.accessToken ?? Array.from(crypto.getRandomValues(new Uint8Array(32)),
          (byte) => byte.toString(16).padStart(2, "0")).join("");
        const pending = {
          state: "pending" as const, key: previous?.key ?? crypto.randomUUID(),
          fingerprint, items: previous?.items ?? requestItems, expectedPrices, accessToken, uncertain: true,
        };
        saveCheckoutAttempt(pending);
        if (mounted.current) setAttempt(pending);
        let response;
        try {
          response = await fetchCheckoutJson("/api/public/checkout/orders", {
            method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": pending.key },
            cache: "no-store", body: JSON.stringify({ details, items: requestItems, expectedPrices: pending.expectedPrices, accessToken,
              expectedShipping: shippingReady ? shipping.amount : undefined }),
          }, controller.signal, 25_000);
        } catch {
          throw new Error("We could not confirm whether your order was created. Retry with the same details and cart; do not start another order.");
        }
        if (!mounted.current || controller.signal.aborted) return;
        const result = response.data as { error?: unknown; code?: unknown; orderNumber?: unknown; status?: unknown; paymentStatus?: unknown };
        if (!response.ok) {
          const text = typeof result?.error === "string" ? result.error : "Your order could not be created.";
          const rejected = response.status >= 400 && response.status < 500 && response.status !== 429 &&
            result?.code !== "idempotency_conflict" &&
            text !== "This idempotency key was used for a different checkout.";
          if (!previous?.uncertain && (rejected || (response.status === 503 &&
              (result?.code === "checkout_disabled" || result?.code === "shipping_unavailable")))) {
            clearCheckoutAttempt();
            setAttempt(null);
            if (response.status === 409) {
              setRefresh((n) => n + 1);
              setShippingRetry((n) => n + 1);
            }
            throw new Error(text);
          }
          throw new Error(`${text} Your order may have been created. Retry with the same details and cart, or contact us.`);
        }
        if (typeof result?.orderNumber !== "string" || !result.orderNumber.trim() ||
            typeof result.status !== "string" || typeof result.paymentStatus !== "string") {
          throw new Error("We could not confirm your order. Retry with the same details and cart; do not start another order.");
        }
        const confirmation = {
          state: "confirmed" as const, orderNumber: result.orderNumber,
          accessToken, status: result.status, paymentStatus: result.paymentStatus, cartCleared: false,
          items: requestItems,
        };
        payable = { token: accessToken, items: requestItems };
        setAttempt(confirmation);
        try {
          saveCheckoutAttempt(confirmation);
        } catch {
          setMessage("Your order was received, but its confirmation could not be saved. Save your order reference and private link.");
        }
      });
    } catch (error) {
      if (mounted.current) {
        const text = error instanceof CheckoutFetchError
          ? error.message
          : error instanceof Error ? error.message : "Checkout could not be completed. Please try again.";
        setMessage(text);
        setSummaryMessage(text);
        setFocusRevision((n) => n + 1);
      }
    } finally {
      if (postController.current === controller) {
        postController.current = null;
        if (mounted.current) setChecking(false);
      }
    }
    if (payable && mounted.current) {
      await startPayment(payable.token, payable.items, {
        name: String(details.name).trim(), email: String(details.email).trim(),
        contact: String(details.mobile).replace(/[\s-]/g, ""),
      });
    }
  }

  function changeCustomisation(productId: string, key: keyof CartCustomisation, value: string) {
    try {
      updateCustomisation(productId, key, value);
      setCustomisationError("");
    } catch (error) {
      setCustomisationError(error instanceof Error ? error.message : "The customisation could not be saved.");
    }
  }

  function clearSavedCustomisation(productId: string) {
    try {
      clearCustomisation(productId);
      setCustomisationError("");
      setMessage("");
      setCheckedCart("");
    } catch (error) {
      setCustomisationError(error instanceof Error ? error.message : "The customisation could not be cleared.");
    }
  }

  return (
    <main className="checkout-page">
      <header className="checkout-heading">
        <p className="eyebrow">Guest checkout</p>
        <h1 className="serif">{confirmed ? "Payment" : "Your details"}</h1>
        {!confirmed && <p>No account is required.</p>}
        {!checkoutEnabled && <p role="status">Checkout is not yet available. You can check your details and current prices, but cannot place an order or pay.</p>}
      </header>
      {pendingAttempt && <p role="status">A previous order may have been created. Retry with the same details and cart to confirm it, or contact us.</p>}
      {attempt === "loading" || !hydrated ? <p role="status">Loading checkout…</p> : attempt === "unavailable" ? (
        <div role="alert">Saved checkout information is unavailable. Contact us before placing an order.</div>
      ) : attempt?.state === "confirmed" ? (
        <section className="cart-empty checkout-payment" aria-live="polite">
          <h2>{paying ? "Opening secure payment…" : "Complete your payment"}</h2>
          <p>Order reference: <strong>{attempt.orderNumber}</strong></p>
          {message && <p role="status">{message}</p>}
          {attempt.accessToken && (
            <button className="button button-dark" type="button" disabled={paying}
              onClick={() => void startPayment(attempt.accessToken as string, attempt.items)}>Pay now</button>
          )}
          <button className="button checkout-secondary" type="button" disabled={paying} onClick={async () => {
            try {
              await withCheckoutLock(async () => {
                const current = readCheckoutAttempt();
                if (current?.state !== "confirmed" || current.orderNumber !== attempt.orderNumber) {
                  throw new Error("Checkout has changed in another tab. Refresh before starting another order.");
                }
                clearCheckoutAttempt();
                setAttempt(null);
                setMessage("");
              });
            } catch (error) {
              setMessage(error instanceof Error ? error.message : "The saved confirmation could not be cleared. Please try again.");
            }
          }}>Change my order</button>
        </section>
      ) : integrity ? (
        <div role="alert">
          <p>Your cart contains invalid or unreadable data. Return to the cart to resolve it before checkout.</p>
          <Link href="/cart">Return to cart</Link>
        </div>
      ) : items.length === 0 ? (
        <div className="cart-empty">
          <h2>Your cart is empty</h2>
          <p>Add a product before checking out.</p>
          <Link className="button button-dark" href="/shop">Continue shopping</Link>
        </div>
      ) : !validIds ? (
        <div role="alert"><p>Your cart contains invalid or duplicate items.</p><Link href="/cart">Return to cart</Link></div>
      ) : !loaded && attempt?.state !== "pending" ? <p role="status">Loading current prices and availability…</p> : productState?.error && attempt?.state !== "pending" ? (
        <div role="alert">
          <p>{productState.error}</p>
          <button type="button" onClick={() => { setProductState(null); setRefresh((n) => n + 1); }}>Try again</button>
          {" "}<Link href="/cart">Return to cart</Link>
        </div>
      ) : (
        <form className="checkout-layout" noValidate onSubmit={submit} onChange={(event) => {
          const field = event.target as unknown as HTMLInputElement;
          if (field.name === "deliveryPin") setPin(field.value.trim());
          setMessage(""); setCheckedCart(""); setServerCartErrors([]); }}>
          {summaryMessage && (
            <div className="checkout-error-summary" ref={summaryRef} role="alert" tabIndex={-1}>
              <h2>{summaryMessage}</h2>
              <ul>
                {Object.entries(errors).map(([field, error]) => (
                  <li key={field}><a href={`#${field}`}>{error}</a></li>
                ))}
                {serverCartErrors.map((error) => <li key={error}>{error}</li>)}
              </ul>
            </div>
          )}
          <fieldset className="checkout-details" disabled={checking}>
            <section>
              <h2>Customer information</h2>
              <div className="checkout-fields">
                {([
                  ["name", "Full name", "name", "text"],
                  ["mobile", "Mobile number", "tel", "tel"],
                  ["email", "Email address", "email", "email"],
                ] as const).map(([name, label, autoComplete, type]) => (
                  <label key={name}>
                    {label}
                    <input
                      aria-describedby={errors[name] ? `${name}-error` : undefined}
                      aria-invalid={Boolean(errors[name])}
                      id={name}
                      autoComplete={autoComplete}
                      name={name}
                      required
                      type={type}
                      maxLength={name === "email" ? 254 : name === "mobile" ? 20 : 100}
                    />
                    {errors[name] && <span id={`${name}-error`} className="checkout-error">{errors[name]}</span>}
                  </label>
                ))}
              </div>
            </section>
            <section>
              <h2>Delivery address</h2>
              <AddressFields errors={errors} prefix="delivery" />
            </section>
            <section>
              <h2>Billing address</h2>
              <label className="checkout-checkbox">
                <input checked={billingSame} onChange={(event) => setBillingSame(event.target.checked)} type="checkbox" />
                Billing address same as delivery address
              </label>
              {!billingSame && <AddressFields errors={errors} prefix="billing" />}
            </section>
          </fieldset>
          <aside className="checkout-summary">
            <h2>Order summary</h2>
            <Link href="/cart">Return to cart and edit items</Link>
            {items.map((item) => {
              const product = byId.get(item.productId.toLowerCase());
              const image = product?.images.find((entry) => entry.url)?.url;
              const selected = item.customisation && typeof item.customisation === "object"
                ? item.customisation : {};
              const validated = checkedCart === cartKey
                ? validatedLines.find((line) => line.productId.toLowerCase() === item.productId.toLowerCase())
                : undefined;
              return (
                <article className="checkout-item" key={item.productId}>
                  <div className="checkout-item-header">
                    <div className="checkout-image">
                      {image ? <Image alt={product?.name ?? ""} fill sizes="72px" src={image} unoptimized /> : <ProductArt caption={false} hint={product?.name} sizes="72px" />}
                    </div>
                    <div>
                      <strong>{product?.name ?? item.name}</strong>
                      <p>Quantity: {item.quantity}</p>
                      <p>{product ? `${formatCheckoutMoney(checkoutUnitPricing(product, item.quantity).unitPrice)} each` : "Unavailable"}</p>
                      {validated && <p>Line total: {formatCheckoutMoney(validated.lineTotal)}</p>}
                    </div>
                  </div>
                  {product && Object.values(product.customisations).some(Boolean) && (
                    <fieldset disabled={checking} className="checkout-customisations">
                      <legend>Optional customisation requests for {product.name}</legend>
                      <p>Requests are subject to confirmation.</p>
                      {(Object.keys(customisationLabels) as (keyof CartCustomisation)[]).map((key) => {
                        if (!product.customisations[key]) return null;
                        const value = typeof selected[key] === "string" ? selected[key] : "";
                        return (
                          <label key={key}>
                            {customisationLabels[key]}
                            {key === "fragrance" ? (
                              <select value={value} onChange={(event) => changeCustomisation(item.productId, key, event.target.value)}>
                                <option value="">No preference</option>
                                {value && !product.fragrances.includes(value) && <option value={value}>Previously selected fragrance unavailable</option>}
                                {product.fragrances.map((fragrance) => <option key={fragrance} value={fragrance}>{fragrance}</option>)}
                              </select>
                            ) : (
                              <input maxLength={200} value={value} onChange={(event) => changeCustomisation(item.productId, key, event.target.value)} />
                            )}
                            {key === "customQuantities" && <span>Requests do not change the cart quantity.</span>}
                          </label>
                        );
                      })}
                    </fieldset>
                  )}
                  {item.customisation !== undefined &&
                    (typeof item.customisation !== "object" || item.customisation === null || Object.keys(item.customisation).length > 0) && (
                    <button className="checkout-clear" disabled={checking} onClick={() => clearSavedCustomisation(item.productId)} type="button">Clear saved customisations</button>
                  )}
                </article>
              );
            })}
            {customisationError && <p className="checkout-error" role="alert">{customisationError}</p>}
            {[...new Set([...cart.errors, ...(serverErrorCart === cartKey ? serverCartErrors : [])])].map((error) => <p className="checkout-error" role="alert" key={error}>{error}</p>)}
            <div className="checkout-totals">
              <p><strong>{checkedCart === cartKey ? "Validated subtotal" : "Estimated subtotal"}</strong><span>{cart.subtotal ? formatCheckoutMoney(cart.subtotal) : "Unavailable"}</span></p>
              <p><strong>Delivery</strong><span>{shippingReady ? formatCheckoutMoney(shipping.amount) : shippingError ? "Unavailable"
                : shippingKey ? "Calculating…" : "Enter your PIN code"}</span></p>
              {shippingError && (
                <div className="checkout-error" role="alert">
                  {shippingError}{" "}
                  <button className="checkout-clear" type="button" onClick={() => setShippingRetry((n) => n + 1)}>Try again</button>
                </div>
              )}
              <p className="checkout-grand-total"><strong>Total</strong><span>{grandTotal ? formatCheckoutMoney(grandTotal) : "—"}</span></p>
            </div>
            <p className="checkout-policies">
              By ordering you agree to our <Link href="/policies/terms">terms</Link> and{" "}
              <Link href="/policies/returns">returns policy</Link>. Please record a complete unboxing video when
              your parcel arrives: we need it for any damage or return request.
            </p>
            <button className="button button-dark checkout-submit" disabled={checking || (attempt?.state !== "pending" && cart.errors.length > 0)} type="submit">
              {checking ? "Please wait…" : !checkoutEnabled ? "Check details and prices" : attempt?.state === "pending" ? "Retry order"
                : grandTotal ? `Pay ${formatCheckoutMoney(grandTotal)}` : "Pay now"}
            </button>
            {message && (!checkedCart || checkedCart === cartKey) && <p role="status">{message}</p>}
          </aside>
        </form>
      )}
    </main>
  );
}
