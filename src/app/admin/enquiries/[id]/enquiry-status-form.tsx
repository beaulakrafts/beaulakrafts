"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ENQUIRY_STATUS_LABELS } from "@/lib/enquiry-validation";
import { Card } from "../../_components/ui/card";
import { ConfirmModal } from "../../_components/ui/confirm-modal";
import { Toast } from "../../_components/ui/toast";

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
  const [confirmClose, setConfirmClose] = useState(false);

  if (allowedStatuses.length === 0) {
    return (
      <Card id="enquiry-status" title="Update status">
        <p className="ui-muted">This enquiry is closed.</p>
        <Toast message={message} onClose={() => setMessage("")} />
      </Card>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (status === "closed") setConfirmClose(true);
    else void save();
  }

  async function save() {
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
    <Card
      description={`Current: ${ENQUIRY_STATUS_LABELS[currentStatus] ?? currentStatus}`}
      id="enquiry-status"
      title="Update status"
    >
      <form className="category-form" onSubmit={submit}>
        {error && (
          <p className="settings-banner settings-banner-error category-form-wide" role="alert">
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
          <button className="ui-button ui-button-primary" disabled={busy} type="submit">
            {busy ? "Saving…" : "Update status"}
          </button>
        </div>
      </form>
      <Toast message={message} onClose={() => setMessage("")} />
      <ConfirmModal
        cancelLabel="Keep open"
        confirmLabel="Close enquiry"
        danger
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => {
          setConfirmClose(false);
          void save();
        }}
        open={confirmClose}
        title="Close this enquiry?"
      >
        This cannot be undone.
      </ConfirmModal>
    </Card>
  );
}
