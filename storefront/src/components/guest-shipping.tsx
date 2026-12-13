"use client";

import { useEffect, useState } from "react";
import { fetchCheckoutJson } from "@/lib/checkout-fetch";
import { formatCheckoutMoney } from "@/lib/checkout-validation";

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
type CheckoutResult = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
type RazorpayCheckout = { open: () => void; on: (event: string, handler: () => void) => void };
type RazorpayWindow = Window & { Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckout };

async function loadRazorpay() {
  const page = window as RazorpayWindow;
  if (page.Razorpay) return page.Razorpay;
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Payment checkout could not be loaded."));
    document.head.appendChild(script);
  });
  if (!page.Razorpay) throw new Error("Payment checkout could not be loaded.");
  return page.Razorpay;
}

async function deriveConfirmationToken(token: string) {
  const bytes = new TextEncoder().encode(`beaulakrafts-confirmation-v1:${token}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function GuestShipping({ checkoutEnabled }: { checkoutEnabled: boolean }) {
  const [token, setToken] = useState("");
  const [readToken, setReadToken] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [message, setMessage] = useState("Loading your order…");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(async () => {
      const key = "beaulakrafts-order-access";
      const readKey = "beaulakrafts-confirmation";
      const fromLink = window.location.hash.slice(1);
      let value = "";
      let readValue = window.sessionStorage.getItem(readKey) ?? "";
      if (/^[0-9a-f]{64}$/.test(fromLink)) {
        value = fromLink;
        window.sessionStorage.setItem(key, fromLink);
        window.history.replaceState(null, "", window.location.pathname);
      } else if (/^confirmation-[0-9a-f]{64}$/.test(fromLink)) {
        readValue = fromLink.slice("confirmation-".length);
        window.sessionStorage.removeItem(key);
        window.sessionStorage.setItem(readKey, readValue);
        window.history.replaceState(null, "", window.location.pathname);
      } else {
        value = window.sessionStorage.getItem(key) ?? "";
      }
      if (value) {
        readValue = await deriveConfirmationToken(value);
        window.sessionStorage.setItem(readKey, readValue);
      }
      if (!/^[0-9a-f]{64}$/.test(readValue)) throw new Error("Use the private order link saved after checkout.");
      if (controller.signal.aborted) return;
      setToken(value);
      setReadToken(readValue);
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
      const response = await fetchCheckoutJson("/api/public/checkout/payment/confirmation", {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${readValue}` },
        body: JSON.stringify({}),
      }, controller.signal);
      const result = response.data as Confirmation & { error?: string };
      if (!response.ok) throw new Error(result.error || "Order access is unavailable.");
      if (controller.signal.aborted) return;
      setConfirmation(result);
      setMessage("");
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Order access is unavailable.");
    });
    return () => controller.abort();
  }, []);

  async function checkConfirmation() {
    if (busy || !readToken) return;
    setBusy(true);
    try {
      const response = await fetchCheckoutJson("/api/public/checkout/payment/confirmation", {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${readToken}` },
        body: JSON.stringify({}),
      }, new AbortController().signal);
      const result = response.data as Confirmation & { error?: string };
      if (!response.ok) throw new Error(result.error || "Payment confirmation is unavailable.");
      setConfirmation(result);
      if (result.paid) setOrder(null);
      setMessage(result.paymentStatus === "captured" ? "Payment confirmed." :
        result.paid ? "Payment status updated." : "Payment confirmation is pending.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Payment confirmation is unavailable.");
    } finally { setBusy(false); }
  }

  async function accept() {
    if (!checkoutEnabled || busy || !order?.quote) return;
    setBusy(true);
    try {
      const response = await fetchCheckoutJson("/api/public/checkout/order-access", {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "accept", quoteId: order.quote.id }),
      }, new AbortController().signal);
      const result = response.data as { error?: string };
      if (!response.ok) throw new Error(result.error || "The quote could not be accepted.");
      setOrder({ ...order, status: "pending_payment", quote: { ...order.quote, accepted: true } });
      setMessage("Shipping accepted. Review the payment option below.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The quote could not be accepted.");
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    if (!checkoutEnabled || busy) return;
    setBusy(true);
    try {
      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
      const response = await fetchCheckoutJson("/api/public/checkout/order-access", {
        method: "POST", cache: "no-store", headers,
        body: JSON.stringify({ action: "refresh", requestId: crypto.randomUUID() }),
      }, new AbortController().signal);
      const result = response.data as { error?: string };
      if (!response.ok) throw new Error(result.error || "The quote could not be refreshed.");
      const view = await fetchCheckoutJson("/api/public/checkout/order-access", {
        method: "POST", cache: "no-store", headers, body: JSON.stringify({ action: "view" }),
      }, new AbortController().signal);
      const updated = view.data as Order & { error?: string };
      if (!view.ok) throw new Error(updated.error || "Order access is unavailable.");
      setOrder(updated);
      setMessage(updated.quote ? "Shipping quote updated." : "A current shipping quote is unavailable.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The quote could not be refreshed.");
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!checkoutEnabled || busy || !order?.quote?.accepted) return;
    setBusy(true);
    try {
      const response = await fetchCheckoutJson("/api/public/checkout/payment", {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "initiate" }),
      }, new AbortController().signal, 25_000);
      const result = response.data as { error?: string; keyId: string; providerOrderId: string; amount: number; currency: string };
      if (!response.ok) throw new Error(result.error || "Payment could not be started.");
      const Checkout = await loadRazorpay();
      const checkout = new Checkout({
        key: result.keyId, order_id: result.providerOrderId, amount: result.amount, currency: result.currency,
        handler: (payment: CheckoutResult) => {
          void fetchCheckoutJson("/api/public/checkout/payment", {
            method: "POST", cache: "no-store",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: "verify", paymentId: payment.razorpay_payment_id,
              providerOrderId: payment.razorpay_order_id, signature: payment.razorpay_signature }),
          }, new AbortController().signal).then(({ ok }) => {
            setMessage(ok ? "Payment submitted. Confirmation is pending." :
              "Payment confirmation is pending. Please contact support before retrying.");
          }).catch(() => setMessage("Payment confirmation is pending. Please contact support before retrying."))
            .finally(() => setBusy(false));
        },
        modal: { ondismiss: () => { setBusy(false); setMessage("Payment was closed. Its status may need confirmation."); } },
      });
      checkout.on("payment.failed", () => {
        setBusy(false);
        setMessage("Payment was not completed. Its status may need confirmation before retrying.");
      });
      checkout.open();
    } catch (error) {
      setBusy(false);
      setMessage(error instanceof Error ? error.message : "Payment could not be started.");
    }
  }

  return (
    <main className="checkout-page">
      <h1>Your order</h1>
      {!checkoutEnabled && <p role="status">Checkout and payment are not available yet. Existing payment confirmations remain accessible.</p>}
      {message && <p role="status">{message}</p>}
      {confirmation && (
        <section>
          <p>Order reference: <strong>{confirmation.orderNumber}</strong></p>
          <p>Order status: {confirmation.status}</p>
          <p>Payment: {confirmation.paymentStatus === "captured" ? "Confirmed" : confirmation.paymentStatus}</p>
          <h2>Order summary</h2>
          {confirmation.items.map((item, index) => (
            <p key={index}>{item.name} · {item.quantity} × {formatCheckoutMoney(item.unitPrice)} = {formatCheckoutMoney(item.lineTotal)}</p>
          ))}
          {confirmation.total !== null && <p>Total: {formatCheckoutMoney(confirmation.total)}</p>}
        </section>
      )}
      {order && (
        <section>
          <p>Order reference: <strong>{order.orderNumber}</strong></p>
          <h2>Order summary</h2>
          {order.items.map((item, index) => (
            <p key={index}>{item.name} · {item.quantity} × {formatCheckoutMoney(item.unitPrice)} = {formatCheckoutMoney(item.lineTotal)}</p>
          ))}
          <p>Subtotal: {formatCheckoutMoney(order.subtotal)}</p>
          {order.quote ? (
            <>
              <p>Shipping: {formatCheckoutMoney(order.quote.amount)}</p>
              <p>Total: {formatCheckoutMoney(order.quote.total)}</p>
              <p>{order.quote.accepted ? "Reservation expires" : "Quote expires"}: {new Date(order.quote.expiresAt).toLocaleString("en-IN")}</p>
              <p>This shipping charge is fixed for you; the carrier&apos;s final invoice may differ.</p>
              {order.quote.accepted
                ? <button className="button button-dark" type="button" disabled={!checkoutEnabled || busy} onClick={() => void pay()}>Pay securely</button>
                : <button className="button button-dark" type="button" disabled={!checkoutEnabled || busy} onClick={() => void accept()}>Accept shipping quote</button>}
            </>
          ) : <p>A current shipping quote is not available. The order may still need packing or stock revalidation.</p>}
          <button className="button checkout-secondary" type="button" disabled={!checkoutEnabled || busy} onClick={() => void refresh()}>Refresh shipping quote</button>
          <p>Keep your private link safe; anyone with it can access this order.</p>
        </section>
      )}
      {readToken && (
        <section>
          <button className="button checkout-secondary" type="button" disabled={busy} onClick={() => void checkConfirmation()}>Check payment status</button>
          <p><a href={`/checkout/order#confirmation-${readToken}`} rel="noreferrer">Read-only confirmation link</a>. It becomes available when payment is started; keep it private.</p>
        </section>
      )}
    </main>
  );
}
