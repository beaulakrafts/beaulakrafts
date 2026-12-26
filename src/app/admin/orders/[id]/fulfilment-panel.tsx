"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { formatAdminMoney } from "@/lib/admin-money";
import type { OrderDetail } from "@/lib/order-catalog";
import { Card } from "../../_components/ui/card";
import { ConfirmModal } from "../../_components/ui/confirm-modal";
import { Toast } from "../../_components/ui/toast";
import { canSendTracking } from "./next-step";
import { PaymentReconciliation } from "./payment-reconciliation";

const SHIPMENT_LABELS: Record<string, string> = {
  pending: "Pending",
  label_created: "Label created",
  shipped: "Shipped",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  exception: "Exception",
  cancelled: "Cancelled",
};

function formatDate(value: string) {
  return new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

function useAction(orderId: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function run(body: Record<string, unknown>, success: string) {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || "The action failed.");
      setMessage(success);
      router.refresh();
      return true;
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : "The action failed.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { busy, message, error, run, clearMessage: () => setMessage("") };
}

function formValues(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<
    string,
    string
  >;
}

// mainStep: the section the page's main button points to; its submit button is amber.
export function FulfilmentPanel({ order, mainStep = null }: { order: OrderDetail; mainStep?: string | null }) {
  const { busy, message, error, run, clearMessage } = useAction(order.id);
  // Tracking details waiting for "Mark as shipped and email" to be confirmed.
  const [shipping, setShipping] = useState<Record<string, string> | null>(null);
  const { capabilities } = order;
  const canShip = ["processing", "partially_shipped", "shipped"].includes(
    order.status,
  );
  const canSend = canSendTracking(order);
  const { razorpayRefund } = order;
  const reviewable = razorpayRefund ? [] : order.reviews.filter((review) => review.status === "pending");
  const buttonClass = (target: string) =>
    `ui-button${mainStep === target ? " ui-button-primary" : ""}`;

  return (
    <>
      {razorpayRefund && (
        <Card id="refund-from-razorpay" title="Refund from Razorpay">
          {razorpayRefund.state === "conflict" && (
            <p>Razorpay&apos;s refund details don&apos;t match this order. Check the payment in your Razorpay dashboard.</p>
          )}
          {razorpayRefund.state === "pending" && (
            <p>Razorpay is still sending a refund for this order. Come back here once it has finished.</p>
          )}
          {razorpayRefund.state === "failed" && (
            <p>A refund failed in Razorpay, so no money was sent back. Confirm to carry on with the order.</p>
          )}
          {razorpayRefund.state === "ready" && (
            <p>
              Razorpay has refunded {formatAdminMoney(razorpayRefund.amount)} of{" "}
              {formatAdminMoney(order.totalAmount)}. Confirm to record it here. No more money will be sent.
            </p>
          )}
          {capabilities.canRequestRefunds && ["ready", "failed"].includes(razorpayRefund.state) && (
            <div className="category-form-actions">
              <button
                className={buttonClass("#refund-from-razorpay")}
                disabled={busy}
                onClick={() => void run({ action: "refund.confirm" }, "Done. The order is up to date.")}
                type="button"
              >
                {busy ? "Saving…" : razorpayRefund.state === "failed" ? "Carry on with the order" : "Confirm refund"}
              </button>
            </div>
          )}
        </Card>
      )}
      {order.status === "paid" && (
        <Card id="next-steps" title="Paid: what to do next">
          <ol className="ui-steps">
            <li>Pack the order and book the delivery with your courier.</li>
            <li>Add the courier and tracking link under Send tracking to the customer.</li>
            <li>When the parcel arrives, change the order status below to Delivered.</li>
          </ol>
        </Card>
      )}
      {canSend && (
        <Card
          description={`This marks the order Shipped and emails the tracking details to ${order.customerEmail}.`}
          id="send-tracking"
          title="Send tracking to the customer"
        >
          <form
            className="category-form"
            onSubmit={(event) => setShipping(formValues(event))}
          >
            <div className="category-form-field">
              <label htmlFor="send-carrier">Courier name</label>
              <input id="send-carrier" maxLength={100} minLength={2} name="carrierName" required />
            </div>
            <div className="category-form-field">
              <label htmlFor="send-number">Tracking number (optional if you add a link)</label>
              <input id="send-number" maxLength={100} name="trackingNumber" />
            </div>
            <div className="category-form-field category-form-wide">
              <label htmlFor="send-url">Tracking link</label>
              <input id="send-url" name="trackingUrl" placeholder="https://" type="url" />
            </div>
            <div className="category-form-actions category-form-wide">
              <button className={buttonClass("#send-tracking")} disabled={busy} type="submit">
                {busy ? "Sending…" : "Mark as shipped and email customer"}
              </button>
            </div>
          </form>
          <ConfirmModal
            busy={busy}
            confirmLabel="Mark as shipped and email"
            onCancel={() => setShipping(null)}
            onConfirm={() => {
              if (!shipping) return;
              void run(
                { action: "order.ship", ...shipping },
                "Order marked Shipped. The customer will get an email with the tracking details.",
              ).then(() => setShipping(null));
            }}
            open={shipping !== null}
            title={`Email tracking to ${order.customerEmail}?`}
          >
            <p>{shipping?.carrierName}</p>
            {shipping?.trackingNumber && <p>{shipping.trackingNumber}</p>}
            {shipping?.trackingUrl && <p>{shipping.trackingUrl}</p>}
            <p>The order will be marked Shipped.</p>
          </ConfirmModal>
        </Card>
      )}
      {capabilities.canReviewPayments && order.payments.some((payment) =>
        payment.hasRazorpayInitiation || (payment.status === "manual_review" && payment.capturedAt)) &&
        <PaymentReconciliation orderId={order.id} canReconcileStock={capabilities.canReconcileStock &&
          order.status === "manual_payment_review" &&
          order.payments.some((payment) => payment.status === "manual_review" && payment.capturedAt !== null)}
          canCheckProvider={order.payments.some((payment) => payment.hasRazorpayInitiation)}
          escalated={order.payments.some((payment) => payment.reconciliationEscalated)} />}
      <Card id="inventory" title="Inventory">
        <p>
          Reservation: {order.stock.reservationStatus}
          {" · "}
          {order.stock.deducted
            ? "Stock has been deducted for this order."
            : "Stock has not been deducted for this order."}
        </p>
      </Card>

      {error && (
        <p className="fragrance-error" role="alert">
          {error}
        </p>
      )}

      <Card id="shipment-tracking" title="Shipment tracking">
        {order.shipments.length === 0 && <p>No shipments recorded.</p>}
        {order.shipments.map((shipment) => (
          <div key={shipment.id} className="ui-subsection">
            <p>
              <strong>{shipment.carrier}</strong>
              {shipment.trackingNumber ? ` · ${shipment.trackingNumber}` : ""} ·{" "}
              {SHIPMENT_LABELS[shipment.status] ?? shipment.status}
              {shipment.trackingUrl && (
                <>
                  {" · "}
                  <a href={shipment.trackingUrl} rel="noreferrer noopener" target="_blank">
                    Tracking page
                  </a>
                </>
              )}
            </p>
            {shipment.events.length > 0 && (
              <ul className="ui-list">
                {shipment.events.map((entry) => (
                  <li key={entry.id}>
                    {formatDate(entry.occurredAt)} · {entry.description}
                    {entry.location ? ` · ${entry.location}` : ""}
                  </li>
                ))}
              </ul>
            )}
            {capabilities.canManageShipments && shipment.allowedStatuses.length > 0 && (
              <form
                className="category-form"
                onSubmit={(event) => {
                  const values = formValues(event);
                  const form = event.currentTarget;
                  void run(
                    {
                      action: "shipment.update",
                      shipmentId: shipment.id,
                      expectedStatus: shipment.status,
                      status: values.status,
                    },
                    "Shipment updated.",
                  ).then((ok) => ok && form.reset());
                }}
              >
                <div className="category-form-field">
                  <label htmlFor={`ship-status-${shipment.id}`}>Update status</label>
                  <select id={`ship-status-${shipment.id}`} name="status">
                    {shipment.allowedStatuses.map((value) => (
                      <option key={value} value={value}>
                        {SHIPMENT_LABELS[value] ?? value}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="category-form-actions">
                  <button className="ui-button" disabled={busy} type="submit">
                    Update shipment
                  </button>
                </div>
              </form>
            )}
            {capabilities.canManageShipments && shipment.status !== "cancelled" && (
              <form
                className="category-form"
                onSubmit={(event) => {
                  const values = formValues(event);
                  const form = event.currentTarget;
                  void run(
                    {
                      action: "shipment.event",
                      shipmentId: shipment.id,
                      idempotencyKey: crypto.randomUUID(),
                      description: values.description,
                      location: values.location,
                      occurredAt: new Date().toISOString(),
                    },
                    "Tracking event added.",
                  ).then((ok) => ok && form.reset());
                }}
              >
                <div className="category-form-field">
                  <label htmlFor={`event-desc-${shipment.id}`}>Tracking event</label>
                  <input id={`event-desc-${shipment.id}`} maxLength={500} minLength={3} name="description" required />
                </div>
                <div className="category-form-field">
                  <label htmlFor={`event-loc-${shipment.id}`}>Location (optional)</label>
                  <input id={`event-loc-${shipment.id}`} maxLength={200} name="location" />
                </div>
                <div className="category-form-actions category-form-wide">
                  <button className="ui-button" disabled={busy} type="submit">
                    Add event
                  </button>
                </div>
              </form>
            )}
          </div>
        ))}
        {capabilities.canManageShipments && canShip && !canSend && (
          <form
            className="category-form"
            onSubmit={(event) => {
              const values = formValues(event);
              const form = event.currentTarget;
              void run(
                { action: "shipment.create", ...values },
                "Shipment created.",
              ).then((ok) => ok && form.reset());
            }}
          >
            <div className="category-form-field">
              <label htmlFor="ship-carrier">Carrier</label>
              <input id="ship-carrier" maxLength={100} minLength={2} name="carrierName" required />
            </div>
            <div className="category-form-field">
              <label htmlFor="ship-number">Tracking number</label>
              <input id="ship-number" maxLength={100} name="trackingNumber" required />
            </div>
            <div className="category-form-field category-form-wide">
              <label htmlFor="ship-url">Tracking URL (optional)</label>
              <input id="ship-url" name="trackingUrl" type="url" />
            </div>
            <div className="category-form-actions category-form-wide">
              <button className="ui-button" disabled={busy} type="submit">
                Create shipment
              </button>
            </div>
          </form>
        )}
      </Card>

      <Card id="payment-review" title="Payment review">
        {order.reviews.length === 0 && <p>No payment reviews.</p>}
        {order.reviews.map((review) => (
          <p key={review.id}>
            {review.status.replaceAll("_", " ")} · {review.reason}
          </p>
        ))}
        {capabilities.canReviewPayments &&
          reviewable.map((review) => (
            <form
              key={review.id}
              className="category-form"
              onSubmit={(event) => {
                const values = formValues(event);
                const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
                void run(
                  {
                    action: "payment.review",
                    reviewId: review.id,
                    decision: submitter?.value,
                    note: values.note,
                  },
                  "Payment review decision recorded.",
                );
              }}
            >
              <div className="category-form-field category-form-wide">
                <label htmlFor={`review-note-${review.id}`}>Decision note</label>
                <input id={`review-note-${review.id}`} maxLength={500} minLength={3} name="note" required />
              </div>
              <div className="category-form-actions category-form-wide">
                <button className={buttonClass("#payment-review")} disabled={busy} name="decision" type="submit" value="fulfil">
                  Accept payment and fulfil
                </button>
                <button className="ui-button" disabled={busy} name="decision" type="submit" value="refund">
                  Mark for refund
                </button>
              </div>
            </form>
          ))}
      </Card>

      <Card
        description="Refund the customer in your Razorpay dashboard. It then shows higher up on this page, where you confirm it. The boxes below only keep a record; they don't send any money."
        id="refunds"
        title="Refunds"
      >
        {order.refunds.length === 0 && <p>No refunds recorded.</p>}
        {order.refunds.map((refund) => (
          <div key={refund.id} className="ui-subsection">
            <p>
              {formatAdminMoney(refund.amount)} · {refund.status}
              {refund.providerRefundId ? ` · ${refund.providerRefundId}` : ""} ·{" "}
              {formatDate(refund.createdAt)}
              {refund.reason ? ` · ${refund.reason}` : ""}
            </p>
            {capabilities.canRequestRefunds && refund.status === "pending" && (
              <form
                className="category-form"
                onSubmit={(event) => {
                  const values = formValues(event);
                  const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
                  void run(
                    {
                      action: "refund.outcome",
                      refundId: refund.id,
                      outcome: submitter?.value,
                      providerRefundId: values.providerRefundId,
                      note: values.note,
                    },
                    "Refund outcome recorded.",
                  );
                }}
              >
                <div className="category-form-field">
                  <label htmlFor={`rf-id-${refund.id}`}>Razorpay refund ID</label>
                  <input id={`rf-id-${refund.id}`} maxLength={100} name="providerRefundId" />
                </div>
                <div className="category-form-field">
                  <label htmlFor={`rf-note-${refund.id}`}>Note</label>
                  <input id={`rf-note-${refund.id}`} maxLength={500} minLength={3} name="note" required />
                </div>
                <div className="category-form-actions category-form-wide">
                  <button className="ui-button" disabled={busy} name="outcome" type="submit" value="processed">
                    Record as refunded in Razorpay
                  </button>
                  <button className="ui-button" disabled={busy} name="outcome" type="submit" value="failed">
                    Record as failed
                  </button>
                </div>
              </form>
            )}
          </div>
        ))}
        {capabilities.canRequestRefunds &&
          order.payments
            .filter((payment) =>
              ["captured", "partially_refunded", "refund_pending"].includes(payment.status),
            )
            .map((payment) => (
              <form
                key={payment.id}
                className="category-form"
                onSubmit={(event) => {
                  const values = formValues(event);
                  const form = event.currentTarget;
                  void run(
                    {
                      action: "refund.request",
                      paymentAttemptId: payment.id,
                      amount: values.amount,
                      reason: values.reason,
                      idempotencyKey: crypto.randomUUID(),
                    },
                    "Refund request recorded. No money has been moved.",
                  ).then((ok) => ok && form.reset());
                }}
              >
                <div className="category-form-field">
                  <label htmlFor={`rq-amt-${payment.id}`}>
                    Refund amount (payment {formatAdminMoney(payment.amount)})
                  </label>
                  <input id={`rq-amt-${payment.id}`} inputMode="decimal" name="amount" required />
                </div>
                <div className="category-form-field">
                  <label htmlFor={`rq-why-${payment.id}`}>Reason</label>
                  <input id={`rq-why-${payment.id}`} maxLength={500} minLength={3} name="reason" required />
                </div>
                <div className="category-form-actions category-form-wide">
                  <button className="ui-button" disabled={busy} type="submit">
                    Record refund request
                  </button>
                </div>
              </form>
            ))}
      </Card>

      <Toast message={message} onClose={clearMessage} />
    </>
  );
}
