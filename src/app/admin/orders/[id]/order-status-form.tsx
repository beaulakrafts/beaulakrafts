"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ORDER_STATUS_LABELS } from "@/lib/order-validation";
import { Card } from "../../_components/ui/card";
import { ConfirmModal } from "../../_components/ui/confirm-modal";
import { Toast } from "../../_components/ui/toast";

export function OrderStatusForm({
  orderId,
  currentStatus,
  allowedStatuses,
  main = false,
}: {
  orderId: string;
  currentStatus: string;
  allowedStatuses: string[];
  // True when the page's main button points here; the submit button is then amber too.
  main?: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(allowedStatuses[0] ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);

  if (allowedStatuses.length === 0) {
    return (
      <Card id="order-status" title="Update status">
        <p>
          No manual status changes are available while the order is{" "}
          {ORDER_STATUS_LABELS[currentStatus] ?? currentStatus}. Payment and
          refund states are updated by the payment provider.
        </p>
        {/* Still shown after a change that leaves no further status to choose. */}
        <Toast message={message} onClose={() => setMessage("")} />
      </Card>
    );
  }

  async function save() {
    if (busy) return;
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
      setConfirmCancel(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (status === "cancelled") {
      setConfirmCancel(true);
      return;
    }
    void save();
  }

  return (
    <Card
      description={`Current: ${ORDER_STATUS_LABELS[currentStatus] ?? currentStatus}`}
      id="order-status"
      title="Update status"
    >
      <form className="category-form" onSubmit={submit}>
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
            className={`ui-button${main ? " ui-button-primary" : ""}`}
            disabled={busy}
            type="submit"
          >
            {busy ? "Saving…" : "Update status"}
          </button>
        </div>
      </form>
      <ConfirmModal
        busy={busy}
        cancelLabel="Keep order"
        confirmLabel="Cancel order"
        danger
        onCancel={() => setConfirmCancel(false)}
        onConfirm={() => void save()}
        open={confirmCancel}
        title="Cancel this order?"
      >
        <p>Reserved stock is released and deducted stock is returned. This cannot be undone.</p>
      </ConfirmModal>
      <Toast message={message} onClose={() => setMessage("")} />
    </Card>
  );
}
