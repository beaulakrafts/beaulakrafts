"use client";

// Sticks to the bottom of the screen while a form has changes that are not saved.
export function SaveBar({
  visible,
  saving = false,
  message = "Unsaved changes",
  saveLabel = "Save",
  onSave,
  onDiscard,
}: {
  visible: boolean;
  saving?: boolean;
  message?: string;
  saveLabel?: string;
  onSave: () => void;
  onDiscard: () => void;
}) {
  if (!visible) return null;
  return (
    <div aria-label="Unsaved changes" className="ui-save-bar" role="region">
      <p>{message}</p>
      <div className="ui-save-bar-actions">
        <button className="ui-button" disabled={saving} onClick={onDiscard} type="button">
          Discard
        </button>
        <button className="ui-button ui-button-primary" disabled={saving} onClick={onSave} type="button">
          {saving ? "Saving…" : saveLabel}
        </button>
      </div>
    </div>
  );
}
