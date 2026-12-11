"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ORDER_STATUS_LABELS } from "@/lib/order-validation";

export function OrderStatusForm({
  orderId,
  currentStatus,
  allowedStatuses,
}: {
  orderId: string;
  currentStatus: string;
  allowedStatuses: string[];
}) {
  const router = useRouter();
  const [status, setStatus] = useState(allowedStatuses[0] ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  if (allowedStatuses.length === 0) {
    return (
      <section className="fragrance-list-panel" aria-label="Update status">
        <h2>Update status</h2>
        <p>
          No manual status changes are available while the order is{" "}
          {ORDER_STATUS_LABELS[currentStatus] ?? currentStatus}. Payment and
          refund states are updated by the payment provider.
        </p>
      </section>
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (
      status === "cancelled" &&
      !window.confirm(
        "Cancel this order? Reserved stock is released and deducted stock is returned. This cannot be undone.",
      )
    ) {
      return;
    }
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, expectedStatus: currentStatus, reason }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error || "The order status could not be updated.");
      }
      setReason("");
      setMessage("Order status updated.");
      router.refresh();
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "The order status could not be updated.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="fragrance-add-panel" aria-labelledby="order-status-title">
      <div>
        <h2 id="order-status-title">Update status</h2>
        <p>Current: {ORDER_STATUS_LABELS[currentStatus] ?? currentStatus}</p>
      </div>
      <form className="category-form" onSubmit={submit}>
        {message && (
          <p className="fragrance-success category-form-wide" role="status">
            {message}
          </p>
        )}
        {error && (
          <p className="fragrance-error category-form-wide" role="alert">
            {error}
          </p>
        )}
        <div className="category-form-field">
          <label htmlFor="order-new-status">New status</label>
          <select
            id="order-new-status"
            onChange={(event) => setStatus(event.target.value)}
            value={status}
          >
            {allowedStatuses.map((value) => (
              <option key={value} value={value}>
                {ORDER_STATUS_LABELS[value] ?? value}
              </option>
            ))}
          </select>
        </div>
        <div className="category-form-field">
          <label htmlFor="order-status-reason">Reason</label>
          <input
            id="order-status-reason"
            maxLength={500}
            minLength={3}
            onChange={(event) => setReason(event.target.value)}
            required
            value={reason}
          />
        </div>
        <div className="category-form-actions category-form-wide">
          <button
            className="product-button product-button-primary"
            disabled={busy}
            type="submit"
          >
            {busy ? "Saving…" : "Update status"}
          </button>
        </div>
      </form>
    </section>
  );
}
