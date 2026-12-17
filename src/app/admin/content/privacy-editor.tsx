"use client";

import { useState, type FormEvent } from "react";
import { PRIVACY_SECTIONS, formatPolicyDate, type PrivacyPolicy } from "@/lib/privacy-policy";

export function PrivacyEditor({ canEdit, initial }: { canEdit: boolean; initial: PrivacyPolicy }) {
  const [policy, setPolicy] = useState(initial);
  const [important, setImportant] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/content/privacy", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notice: policy.notice, sections: policy.sections, important }),
      });
      const result = (await response.json()) as { error?: string; version: number; updatedOn: string };
      if (!response.ok) throw new Error(result.error || "The privacy policy could not be saved.");
      setPolicy((current) => ({ ...current, version: result.version, updatedOn: result.updatedOn }));
      setImportant(false);
      setMessage(`Saved. Version ${result.version} is live.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The privacy policy could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings-card" id="content-privacy">
      <header className="settings-card-header">
        <h2>Privacy policy and cookie notice</h2>
        <p>
          Version {policy.version}, last updated {formatPolicyDate(policy.updatedOn)}. Saving updates the live site at once.
          Leave an empty line between paragraphs, and start a line with &quot;- &quot; for a list.
        </p>
      </header>
      <form className="settings-form" onSubmit={save}>
        <div className="settings-field settings-field-wide">
          <label htmlFor="privacy-notice">Cookie notice</label>
          <textarea
            disabled={!canEdit}
            id="privacy-notice"
            maxLength={300}
            onChange={(event) => setPolicy({ ...policy, notice: event.target.value })}
            rows={3}
            value={policy.notice}
          />
        </div>
        {PRIVACY_SECTIONS.map(({ id, heading }) => (
          <div className="settings-field settings-field-wide" key={id}>
            <label htmlFor={`privacy-${id}`}>{heading}</label>
            <textarea
              disabled={!canEdit}
              id={`privacy-${id}`}
              maxLength={5000}
              onChange={(event) =>
                setPolicy({ ...policy, sections: { ...policy.sections, [id]: event.target.value } })}
              rows={7}
              value={policy.sections[id]}
            />
          </div>
        ))}
        <label className="settings-field-wide privacy-important">
          <input
            checked={important}
            disabled={!canEdit}
            onChange={(event) => setImportant(event.target.checked)}
            type="checkbox"
          />
          <span>
            This is an important change. Raise the version and show the cookie notice to everyone again.
          </span>
        </label>
        {error && <p className="settings-feedback settings-feedback-error settings-field-wide" role="alert">{error}</p>}
        {message && <p className="settings-feedback settings-feedback-success settings-field-wide" role="status">{message}</p>}
        {canEdit && (
          <div className="settings-actions settings-field-wide">
            <button className="settings-button" disabled={busy} type="submit">
              {busy ? "Saving…" : "Save privacy policy"}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
