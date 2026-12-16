"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { ProductArt } from "@/components/product-art";
import { formatCheckoutMoney } from "@/lib/checkout-validation";
import {
  deriveConfirmationToken, needsReview, requestConfirmation, requestGuestOrder,
  type GuestConfirmation, type GuestOrder,
} from "@/lib/guest-order-view";

type Props = {
  token?: string;
  orderNumber: string;
  paying: boolean;
  message: string;
  imageFor: (name: string) => string | undefined;
  onPay: () => void;
  onSettled: () => void;
  onChange: () => void;
};

// Shown behind the Razorpay window, and when a customer comes back to an order
// they have not paid for. Amounts come from the saved order, not from the cart.
export function CheckoutPaymentPanel({ token, orderNumber, paying, message, imageFor, onPay, onSettled, onChange }: Props) {
  const [order, setOrder] = useState<GuestOrder | null>(null);
  const [state, setState] = useState<"loading" | "open" | "expired" | "settled" | "unknown">(token ? "loading" : "unknown");

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void (async () => {
      const view = await requestGuestOrder(token, controller.signal);
      if (controller.signal.aborted) return;
      if (view.ok) {
        const result = view.data as GuestOrder;
        setOrder(result);
        setState(result.quote?.accepted ? "open" : "expired");
        return;
      }
      if (view.status !== 403) { setState("unknown"); return; }
      // Access closes once an order is paid or has timed out; find out which.
      const response = await requestConfirmation(await deriveConfirmationToken(token), controller.signal);
      if (controller.signal.aborted) return;
      const confirmation = response.data as GuestConfirmation;
      if (response.ok && (confirmation.paid || needsReview(confirmation))) setState("settled");
      else if (response.status === 403 || (response.ok && confirmation.status === "expired_payment")) setState("expired");
      else setState("unknown");
    })().catch(() => { if (!controller.signal.aborted) setState("unknown"); });
    return () => controller.abort();
  }, [token]);

  if (state === "settled") {
    return (
      <section className="payment-card">
        <h1>We have your payment</h1>
        <p className="payment-lead">You don&apos;t need to pay again.</p>
        <button className="button button-dark" type="button" onClick={onSettled}>See my order</button>
      </section>
    );
  }

  if (state === "expired" && !paying) {
    return (
      <section className="payment-card">
        <h1>This order has timed out</h1>
        <p className="payment-lead">It wasn&apos;t paid in time, so we released the items. You can order again from your bag.</p>
        {message && <p className="payment-message" role="status">{message}</p>}
        <button className="button button-dark" type="button" onClick={onChange}>Order again</button>
        <p className="payment-reference">Order reference<br />{orderNumber}</p>
      </section>
    );
  }

  const total = order?.quote?.total;
  return (
    <section className="payment-card">
      <h1>{paying ? "Opening secure payment…" : "One step left"}</h1>
      <p className="payment-lead">
        {paying ? "Please keep this page open." : "Check your order, then pay to confirm it."}
      </p>
      {state === "loading" && !order && <p className="payment-loading" role="status">Loading your order…</p>}
      {order && (
        <>
          <ul className="payment-items">
            {order.items.map((item, index) => {
              const image = imageFor(item.name);
              return (
                <li key={index}>
                  <span className="checkout-image">
                    {image ? <Image alt="" fill sizes="72px" src={image} unoptimized />
                      : <ProductArt caption={false} hint={item.name} sizes="72px" />}
                  </span>
                  <span className="payment-item-name">{item.name}<small>Quantity: {item.quantity}</small></span>
                  <span>{formatCheckoutMoney(item.lineTotal)}</span>
                </li>
              );
            })}
          </ul>
          {order.quote && (
            <dl className="payment-totals">
              <div><dt>Subtotal</dt><dd>{formatCheckoutMoney(order.subtotal)}</dd></div>
              <div><dt>Delivery</dt><dd>{Number(order.quote.amount) > 0 ? formatCheckoutMoney(order.quote.amount) : "Free"}</dd></div>
              <div className="payment-total"><dt>Total</dt><dd>{formatCheckoutMoney(order.quote.total)}</dd></div>
            </dl>
          )}
        </>
      )}
      {message && <p className="payment-message" role="status">{message}</p>}
      {token && (
        <button className="button button-dark" type="button" disabled={paying} onClick={onPay}>
          {paying ? "Please wait…" : total ? `Pay ${formatCheckoutMoney(total)}` : "Pay now"}
        </button>
      )}
      <p className="payment-secure">Secure payment by Razorpay</p>
      <button className="payment-change" type="button" disabled={paying} onClick={onChange}>Change my order</button>
      <p className="payment-reference">Order reference<br />{orderNumber}</p>
    </section>
  );
}
