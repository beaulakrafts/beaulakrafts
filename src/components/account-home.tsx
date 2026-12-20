"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useCart } from "@/components/cart-provider";
import { accountRequest } from "@/lib/account-request";
import type { CartCustomisation } from "@/lib/cart";
import { formatCheckoutMoney } from "@/lib/checkout-validation";
import { formatSplit, parseSplit, setColour } from "@/lib/colours";
import type { AccountOrder, SavedDetails } from "@/lib/customer-account";
import { ORDER_STEPS, orderStep } from "@/lib/guest-order-view";
import type { PublicProduct } from "@/lib/public-catalog";
import { OrderProgress } from "./order-progress";

const OTHER_STATUS: Record<string, string> = {
  cancelled: "Cancelled", refunded: "Refunded", partially_refunded: "Partly refunded", refund_pending: "Refund on its way",
};

const FIELDS = [
  ["name", "Full name", "name", 100],
  ["mobile", "Mobile number", "tel", 20],
  ["deliveryLine1", "Address line 1", "address-line1", 200],
  ["deliveryLine2", "Address line 2 (optional)", "address-line2", 200],
  ["deliveryCity", "City", "address-level2", 100],
  ["deliveryState", "State", "address-level1", 100],
  ["deliveryPin", "PIN code", "postal-code", 6],
] as const;

const orderDate = (value: string) =>
  new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

function OrderCard({ order }: { order: AccountOrder }) {
  const { items, addItem } = useCart();
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);
  const [problems, setProblems] = useState<string[]>([]);
  const step = orderStep(order.status);

  // Puts the same products in the cart at today's prices. The cart checks stock as usual.
  async function orderAgain() {
    if (busy) return;
    setBusy(true);
    setAdded(0);
    setProblems([]);
    const failed: string[] = [];
    let count = 0;
    try {
      const ids = order.items.map((item) => item.productId).filter(Boolean).join(",");
      const response = await fetch(`/api/public/cart-products?ids=${ids}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const products = (await response.json()) as PublicProduct[];
      for (const item of order.items) {
        const product = products.find(({ id }) => id === item.productId);
        if (!product) {
          failed.push(`${item.name} is no longer for sale.`);
          continue;
        }
        const colours = parseSplit(item.colour);
        const inCart = items.find(({ productId }) => productId === product.id);
        let customisation: CartCustomisation | undefined = inCart?.customisation;
        if (product.colours.length) {
          if (!colours.length || colours.some(({ colour }) => !product.colours.includes(colour))) {
            failed.push(`${product.name}: choose a colour on its product page.`);
            continue;
          }
          let split = parseSplit(inCart?.customisation?.colour);
          for (const { colour, count: pieces } of colours) {
            split = setColour(split, colour, (split.find((entry) => entry.colour === colour)?.count ?? 0) + pieces);
          }
          customisation = { ...customisation, colour: formatSplit(split) };
        }
        try {
          await addItem({
            productId: product.id, name: product.name, slug: product.slug, price: product.price,
            imageUrl: product.images[0]?.url ?? null, ...(customisation ? { customisation } : {}),
          }, item.quantity);
          count++;
        } catch (reason) {
          failed.push(`${product.name}: ${reason instanceof Error ? reason.message : "it could not be added."}`);
        }
      }
    } catch {
      failed.push("We couldn't check these products. Please try again.");
    }
    setAdded(count);
    setProblems(failed);
    setBusy(false);
  }

  return (
    <article aria-label={`Order ${order.orderNumber}`} className="account-order">
      <h3 className="order-reference">{order.orderNumber}</h3>
      <p>{orderDate(order.placedAt)} · {ORDER_STEPS[step] ?? OTHER_STATUS[order.status] ?? "Please contact us about this order"}</p>
      {step < 3 && <OrderProgress shipments={order.shipments} status={order.status} />}
      <div className="checkout-totals">
        {order.items.map((item, index) => (
          <p key={index}>{item.name} × {item.quantity}<span>{formatCheckoutMoney(item.lineTotal)}</span></p>
        ))}
        <p className="checkout-grand-total">
          <strong>Total, including delivery</strong><span>{formatCheckoutMoney(order.total)}</span>
        </p>
      </div>
      <button aria-label={`Order again: ${order.orderNumber}`} className="button checkout-secondary" disabled={busy} onClick={() => void orderAgain()} type="button">
        {busy ? "Adding…" : "Order again"}
      </button>
      <div role="status">
        {added > 0 && <p>Added to your cart at today&apos;s prices. <Link href="/cart">Go to cart</Link></p>}
        {problems.map((problem) => <p className="account-problem" key={problem}>{problem}</p>)}
      </div>
    </article>
  );
}

export function AccountHome({ email, orders, details, suggested }: {
  email: string; orders: AccountOrder[]; details: SavedDetails | null; suggested: SavedDetails | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [accountError, setAccountError] = useState("");
  const start = details ?? suggested;

  async function run(action: string, body: Record<string, unknown>, showError: (text: string) => void) {
    setBusy(true);
    setError("");
    setErrors({});
    setMessage("");
    setAccountError("");
    const result = await accountRequest(action, body);
    setBusy(false);
    if (result.signedOut) router.refresh();
    if (result.error) {
      setErrors(result.errors ?? {});
      showError(result.error);
      return false;
    }
    router.refresh();
    return true;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (await run("details", body, setError)) setMessage("Saved. We'll fill these in for you at checkout.");
  }

  return (
    <>
      <header className="checkout-heading">
        <h1>Your account</h1>
        <p>Signed in as {email}</p>
      </header>

      <h2 className="track-heading">Your orders</h2>
      {orders.length ? orders.map((order) => <OrderCard key={order.orderNumber} order={order} />) : (
        <section className="checkout-summary">
          <p>We have no paid orders with this email yet. If you used a different email when you ordered, sign in with that one.</p>
          <Link href="/shop">Visit the shop</Link>
        </section>
      )}

      <h2 className="track-heading">Your details</h2>
      <form className="checkout-summary track-form" key={details ? "saved" : "new"} noValidate onSubmit={save}>
        <p className="account-note">
          {!details && suggested
            ? "These are from your last order. Save them and we'll fill them in at checkout."
            : "Save these and we'll fill them in at checkout. You can still change them there."}
        </p>
        <div className="checkout-fields">
          {FIELDS.map(([name, label, autoComplete, maxLength]) => (
            <label key={name}>{label}
              <input
                aria-describedby={errors[name] ? `${name}-error` : undefined}
                aria-invalid={Boolean(errors[name])}
                autoComplete={autoComplete}
                defaultValue={start?.[name]}
                inputMode={name === "deliveryPin" ? "numeric" : undefined}
                maxLength={maxLength}
                name={name}
                required={name !== "deliveryLine2"}
                type={name === "mobile" ? "tel" : "text"}
              />
              {errors[name] && <span className="checkout-error" id={`${name}-error`}>{errors[name]}</span>}
            </label>
          ))}
        </div>
        <button className="button button-dark" disabled={busy} type="submit">Save details</button>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        {details && (
          <p className="account-links">
            <button className="text-button" disabled={busy} type="button"
              onClick={() => void run("details", { remove: true }, setError)}>Remove saved details</button>
          </p>
        )}
      </form>

      <div className="account-links">
        <button className="text-button" disabled={busy} onClick={() => void run("sign-out", {}, setAccountError)} type="button">Sign out</button>
        {!confirming && (
          <button className="text-button" disabled={busy} onClick={() => setConfirming(true)} type="button">Delete my account</button>
        )}
      </div>
      {confirming && (
        <section aria-label="Delete my account" className="checkout-summary">
          <p className="account-note">Delete your account and saved details? We keep your order records, because tax rules need them.</p>
          <button autoFocus className="button checkout-secondary" disabled={busy} onClick={() => setConfirming(false)} type="button">Keep my account</button>
          <button className="button button-dark" disabled={busy} onClick={() => void run("delete", {}, setAccountError)} type="button">Yes, delete it</button>
        </section>
      )}
      {accountError && <p className="account-problem" role="alert">{accountError}</p>}
    </>
  );
}
