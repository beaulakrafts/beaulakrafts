"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchCheckoutJson } from "@/lib/checkout-fetch";
import { formatCheckoutMoney } from "@/lib/checkout-validation";
import { PAYMENT_SUBMITTED_KEY, payForOrder } from "@/lib/razorpay-checkout";

type Quote = { id: string; amount: string; total: string; expiresAt: string; accepted: boolean };
type Order = {
  orderNumber: string; status: string; subtotal: string;
  items: { name: string; quantity: number; unitPrice: string; lineTotal: string }[];
  quote: Quote | null;
};
type Confirmation = {
  orderNumber: string; status: string; paymentStatus: string; total: string | null; paid: boolean;
  items: Order["items"];
};

const ACCESS_KEY = "beaulakrafts-order-access";
const READ_KEY = "beaulakrafts-confirmation";
const POLL_MS = 3_000;
const POLL_LIMIT = 30;

async function deriveConfirmationToken(token: string) {
  const bytes = new TextEncoder().encode(`beaulakrafts-confirmation-v1:${token}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fetchConfirmation(readToken: string, signal: AbortSignal) {
  const response = await fetchCheckoutJson("/api/public/checkout/payment/confirmation", {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${readToken}` },
    body: JSON.stringify({}),
  }, signal);
  const result = response.data as Confirmation & { error?: string };
  if (!response.ok) throw new Error(result.error || "Order access is unavailable.");
  return result;
}

const needsReview = (confirmation: Confirmation) =>
  !confirmation.paid && (confirmation.paymentStatus === "manual_review" || confirmation.status === "manual_payment_review");

export function GuestShipping({ checkoutEnabled }: { checkoutEnabled: boolean }) {
  const [token, setToken] = useState("");
  const [readToken, setReadToken] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [message, setMessage] = useState("Loading your order…");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(async () => {
      const fromLink = window.location.hash.slice(1);
      let value = "";
      let readValue = window.sessionStorage.getItem(READ_KEY) ?? "";
      if (/^[0-9a-f]{64}$/.test(fromLink)) {
        value = fromLink;
        window.sessionStorage.setItem(ACCESS_KEY, fromLink);
        window.history.replaceState(null, "", window.location.pathname);
      } else if (/^confirmation-[0-9a-f]{64}$/.test(fromLink)) {
        readValue = fromLink.slice("confirmation-".length);
        window.sessionStorage.removeItem(ACCESS_KEY);
        window.sessionStorage.setItem(READ_KEY, readValue);
        window.history.replaceState(null, "", window.location.pathname);
      } else {
        value = window.sessionStorage.getItem(ACCESS_KEY) ?? "";
      }
      if (value) {
        readValue = await deriveConfirmationToken(value);
        window.sessionStorage.setItem(READ_KEY, readValue);
      }
      if (!/^[0-9a-f]{64}$/.test(readValue)) throw new Error("Open this page from the private order link you saved.");
      if (controller.signal.aborted) return;
      setToken(value);
      setReadToken(readValue);
      if (value && window.sessionStorage.getItem(PAYMENT_SUBMITTED_KEY) === value) {
        setSubmitted(true);
        setMessage("");
        return;
      }
      if (value) {
        const view = await fetchCheckoutJson("/api/public/checkout/order-access", {
          method: "POST", cache: "no-store",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${value}` },
          body: JSON.stringify({ action: "view" }),
        }, controller.signal);
        const result = view.data as Order & { error?: string };
        if (view.ok) {
          if (!controller.signal.aborted) { setOrder(result); setMessage(""); }
          return;
        }
        if (view.status !== 403 && view.status !== 503) throw new Error(result.error || "Order access is unavailable.");
      }
      const result = await fetchConfirmation(readValue, controller.signal);
      if (controller.signal.aborted) return;
      setConfirmation(result);
      setMessage("");
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Order access is unavailable.");
    });
    return () => controller.abort();
  }, []);

  // After Razorpay reports a payment, wait for our server to confirm it.
  useEffect(() => {
    if (!submitted || !readToken) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const check = async () => {
      tries++;
      try {
        const result = await fetchConfirmation(readToken, controller.signal);
        if (controller.signal.aborted) return;
        setConfirmation(result);
        if (result.paid || needsReview(result)) {
          window.sessionStorage.removeItem(PAYMENT_SUBMITTED_KEY);
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      if (tries < POLL_LIMIT) timer = setTimeout(() => void check(), POLL_MS);
      else setMessage("Your bank is taking longer than usual. Please don't pay again. Open this page later, or contact us with your order reference.");
    };
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [submitted, readToken]);

  async function pay() {
    if (!checkoutEnabled || busy || !order?.quote?.accepted) return;
    setBusy(true);
    setMessage("");
    try {
      if (await payForOrder(token) === "submitted") {
        window.sessionStorage.setItem(PAYMENT_SUBMITTED_KEY, token);
        setOrder(null);
        setSubmitted(true);
      } else {
        setMessage("Payment was not completed. You can try again.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Payment could not be started.");
    } finally {
      setBusy(false);
    }
  }

  const paid = confirmation?.paid === true;
  const review = confirmation !== null && needsReview(confirmation);
  const shown = confirmation ?? order;
  const total = confirmation ? confirmation.total : order?.quote?.total;
  const heading = paid ? "Thank you for your order" : review ? "We're checking your order"
    : submitted ? "Confirming your payment…" : "Your order";

  return (
    <main className="checkout-page order-page">
      <header className="checkout-heading">
        <h1>{heading}</h1>
        {paid && <p>Your payment is confirmed. We&apos;ll pack your order and send it with Delhivery.</p>}
        {review && <p>Your payment reached us, but we need to check your order by hand. We&apos;ll contact you. Please don&apos;t pay again.</p>}
        {submitted && !paid && !review && <p role="status">This usually takes a few seconds. Please keep this page open.</p>}
      </header>
      {!checkoutEnabled && !paid && <p role="status">Online payment is not available at the moment.</p>}
      {message && <p role="status" className="order-message">{message}</p>}
      {shown && (
        <section className="checkout-summary">
          <p>Order reference<br /><strong className="order-reference">{shown.orderNumber}</strong></p>
          <div className="checkout-totals">
            {shown.items.map((item, index) => (
              <p key={index}>{item.name} × {item.quantity}<span>{formatCheckoutMoney(item.lineTotal)}</span></p>
            ))}
            {!confirmation && order?.quote && <p>Delivery<span>{formatCheckoutMoney(order.quote.amount)}</span></p>}
            {total && (
              <p className="checkout-grand-total">
                <strong>{paid ? "Total paid, including delivery" : "Total"}</strong><span>{formatCheckoutMoney(total)}</span>
              </p>
            )}
          </div>
          {!confirmation && order && (order.quote?.accepted ? (
            <button className="button button-dark checkout-submit" type="button" disabled={!checkoutEnabled || busy} onClick={() => void pay()}>
              {busy ? "Opening payment…" : "Pay now"}
            </button>
          ) : (
            <p>This order has expired and was not paid. <Link href="/cart">Go to your cart</Link> to order again.</p>
          ))}
        </section>
      )}
      {readToken && (paid || submitted) && (
        <p className="order-link">
          <a href={`/checkout/order#confirmation-${readToken}`} rel="noreferrer">Link to this order</a>.{" "}
          Save it to check your order later, and keep it private.
        </p>
      )}
      {(paid || review) && <p><Link className="button button-dark" href="/shop">Continue shopping</Link></p>}
    </main>
  );
}
