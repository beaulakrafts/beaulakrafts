"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ENQUIRY_STATUS_LABELS } from "@/lib/enquiry-validation";

export function EnquiryStatusForm({
  enquiryId,
  currentStatus,
  allowedStatuses,
}: {
  enquiryId: string;
  currentStatus: string;
  allowedStatuses: string[];
}) {
  const router = useRouter();
  const [status, setStatus] = useState(allowedStatuses[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  if (allowedStatuses.length === 0) {
    return (
      <section className="fragrance-list-panel" aria-label="Update status">
        <h2>Update status</h2>
        <p>This enquiry is closed.</p>
      </section>
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (
      status === "closed" &&
      !window.confirm("Close this enquiry? This cannot be undone.")
    ) {
      return;
    }
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch(`/api/admin/enquiries/${enquiryId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, expectedStatus: currentStatus }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error || "The enquiry status could not be updated.");
      }
      setMessage("Enquiry status updated.");
      router.refresh();
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "The enquiry status could not be updated.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="fragrance-add-panel" aria-labelledby="enquiry-status-title">
      <div>
        <h2 id="enquiry-status-title">Update status</h2>
        <p>Current: {ENQUIRY_STATUS_LABELS[currentStatus] ?? currentStatus}</p>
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
          <label htmlFor="enquiry-new-status">New status</label>
          <select
            id="enquiry-new-status"
            onChange={(event) => setStatus(event.target.value)}
            value={status}
          >
            {allowedStatuses.map((value) => (
              <option key={value} value={value}>
                {ENQUIRY_STATUS_LABELS[value] ?? value}
              </option>
            ))}
          </select>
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
