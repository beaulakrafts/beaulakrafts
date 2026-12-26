"use client";

import { useRef, useState, type FormEvent } from "react";
import { PRIVACY_SECTIONS, formatPolicyDate, type PrivacyPolicy } from "@/lib/privacy-policy";
import { Card } from "../_components/ui/card";
import { SaveBar } from "../_components/ui/save-bar";
import { Toast } from "../_components/ui/toast";

export function PrivacyEditor({ canEdit, initial }: { canEdit: boolean; initial: PrivacyPolicy }) {
  const [policy, setPolicy] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const form = useRef<HTMLFormElement>(null);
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
      const next = { ...policy, version: result.version, updatedOn: result.updatedOn };
      setPolicy(next);
      setSaved(next);
      setImportant(false);
      setMessage(`Saved. Version ${result.version} is live.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The privacy policy could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const dirty = important || policy.notice !== saved.notice
    || JSON.stringify(policy.sections) !== JSON.stringify(saved.sections);

  return (
    <Card
      description={
        <>
          Version {policy.version}, last updated {formatPolicyDate(policy.updatedOn)}. Saving updates the live site at once.
          Leave an empty line between paragraphs, and start a line with &quot;- &quot; for a list.
        </>
      }
      id="content-privacy"
      title="Privacy policy and cookie notice"
    >
      <form className="settings-form" onSubmit={save} ref={form}>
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
        {canEdit && (
          <SaveBar
            message={busy ? "Saving…" : "Unsaved changes"}
            onDiscard={() => {
              setPolicy(saved);
              setImportant(false);
              setError("");
            }}
            onSave={() => form.current?.requestSubmit()}
            saveLabel="Save privacy policy"
            saving={busy}
            visible={dirty || busy}
          />
        )}
      </form>
      <Toast message={message} onClose={() => setMessage("")} />
    </Card>
  );
}
