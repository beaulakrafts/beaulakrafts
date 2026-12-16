"use client";

import { useState, type FormEvent } from "react";
import { fetchCheckoutJson } from "@/lib/checkout-fetch";
import { orderStep } from "@/lib/guest-order-view";
import { ORDER_PHONE_DISPLAY, whatsAppOrderUrl } from "@/lib/order-contact";
import type { TrackedOrder } from "@/lib/track-order";
import { OrderProgress } from "./order-progress";

const HEADINGS = ["We've received your order", "We're packing your order", "Your order is on its way", "Your order has been delivered"];

export function TrackOrderForm({ initialOrderNumber }: { initialOrderNumber: string }) {
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    setOrder(null);
    try {
      const result = await fetchCheckoutJson("/api/public/track-order", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values),
      }, new AbortController().signal);
      if (result.ok) setOrder(result.data as TrackedOrder);
      else if (result.status === 429) setError("Too many tries. Please wait a minute and try again.");
      else if (result.status === 404) setError((result.data as { error: string }).error);
      else setError("Order tracking is not available right now. Please try again soon.");
    } catch {
      setError("We couldn't check your order. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const step = order ? orderStep(order.status) : -1;
  const contact = <a href={whatsAppOrderUrl()} rel="noopener noreferrer" target="_blank">WhatsApp us on {ORDER_PHONE_DISPLAY}</a>;

  return (
    <main className="checkout-page order-page">
      <header className="checkout-heading">
        <h1>Track your order</h1>
        <p>Enter your order number and the email address you used at checkout.</p>
      </header>
      <form className="checkout-summary track-form" onSubmit={submit}>
        <div className="checkout-fields">
          <label>Order number
            <input autoCapitalize="characters" autoComplete="off" defaultValue={initialOrderNumber} maxLength={45}
              name="orderNumber" placeholder="BK-7K4MXP" required />
          </label>
          <label>Email address
            <input autoComplete="email" maxLength={254} name="email" required type="email" />
          </label>
        </div>
        <button className="button button-dark" disabled={busy} type="submit">{busy ? "Checking…" : "Track order"}</button>
        {error && <p role="alert">{error}</p>}
      </form>
      {order && (
        <div role="status">
          <h2 className="track-heading">{step >= 0 ? HEADINGS[step] : "Please contact us about this order"}</h2>
          <OrderProgress shipments={order.shipments} status={order.status} />
          <section className="checkout-summary">
            <p>Order number<br /><strong className="order-reference">{order.orderNumber}</strong></p>
            {order.items.map((item, index) => <p key={index}>{item.name} × {item.quantity}</p>)}
          </section>
        </div>
      )}
      <p className="order-link">Need help? {contact}.</p>
    </main>
  );
}
