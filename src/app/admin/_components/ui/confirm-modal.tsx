"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

// Asks before an action that emails a customer or cannot be undone.
// Uses the browser's own dialog, so Escape closes it and focus stays inside.
export function ConfirmModal({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // For risky actions the safe choice has focus first. Chosen on each
      // opening, because the same box can ask about different actions.
      (danger ? cancelRef : confirmRef).current?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open, danger]);

  return (
    <dialog
      aria-labelledby={titleId}
      className="ui-modal"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      ref={ref}
    >
      <h2 id={titleId}>{title}</h2>
      {children && <div className="ui-modal-body">{children}</div>}
      <div className="ui-modal-actions">
        <button className="ui-button" disabled={busy} onClick={onCancel} ref={cancelRef} type="button">
          {cancelLabel}
        </button>
        <button
          className={`ui-button ${danger ? "ui-button-critical" : "ui-button-primary"}`}
          disabled={busy}
          onClick={onConfirm}
          ref={confirmRef}
          type="button"
        >
          {busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
