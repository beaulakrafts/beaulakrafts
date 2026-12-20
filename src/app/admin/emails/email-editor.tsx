"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { customerEmail, signInEmail, type CustomerOrder } from "@/lib/customer-email-message";
import {
  EMAIL_FIELDS, EMAIL_KINDS, ORDER_PLACEHOLDER, type CustomerEmailKind, type EmailContent,
} from "@/lib/email-content";

// Made-up order, used only for the preview.
const SAMPLE: CustomerOrder = {
  id: "preview", orderNumber: "BK-7K4MXP", name: "Priya", email: "", total: "328.00", delivery: "79.00",
  items: [{ name: "Peony Jar Candle", quantity: 1, lineTotal: "249.00" }],
  shipments: [{ carrier: "DTDC", number: "D12345678", url: "https://www.dtdc.in" }],
};

export function EmailEditor({ canEdit, initial }: { canEdit: boolean; initial: EmailContent }) {
  const [content, setContent] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [kind, setKind] = useState<CustomerEmailKind>("customer_paid");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [height, setHeight] = useState(640);
  const frame = useRef<HTMLIFrameElement>(null);

  // Makes the preview as tall as the email, so nothing is cut off.
  function fit() {
    const body = frame.current?.contentDocument?.body;
    if (body) setHeight(body.scrollHeight + 2);
  }
  useEffect(() => {
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const dirty = JSON.stringify(content) !== JSON.stringify(saved);
  const preview = kind === "customer_sign_in"
    ? signInEmail("482913", content[kind]) : customerEmail(kind, SAMPLE, {}, content[kind]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/content/emails", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(content),
      });
      const result = (await response.json()) as EmailContent & { error?: string };
      if (!response.ok) throw new Error(result.error || "The emails could not be saved.");
      setContent(result);
      setSaved(result);
      setMessage("Saved. The next emails will use this wording.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The emails could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings-card" id="content-emails">
      <header className="settings-card-header">
        <h2>Customer emails</h2>
        <p>
          Change the wording of the emails customers get. The name, items, prices, tracking and contact details are
          filled in for you. Write {ORDER_PLACEHOLDER} where you want the order number. Saving changes the next emails at once.
        </p>
      </header>
      <div className="email-editor">
        <form className="settings-form" onSubmit={save}>
          <div className="settings-field settings-field-wide">
            <label htmlFor="email-kind">Email</label>
            <select id="email-kind" onChange={(event) => setKind(event.target.value as CustomerEmailKind)} value={kind}>
              {EMAIL_KINDS.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
            <p className="settings-note">{EMAIL_KINDS.find(({ id }) => id === kind)?.when}</p>
          </div>
          {EMAIL_FIELDS.map(({ id, label, max, lines }) => {
            const field = {
              disabled: !canEdit || busy,
              id: `email-${id}`,
              maxLength: max,
              onChange: (event: { target: { value: string } }) => {
                setMessage("");
                setContent({ ...content, [kind]: { ...content[kind], [id]: event.target.value } });
              },
              value: content[kind][id],
            };
            return (
              <div className="settings-field settings-field-wide" key={id}>
                <label htmlFor={field.id}>{label}</label>
                {lines === 1 ? <input {...field} /> : <textarea {...field} rows={lines} />}
              </div>
            );
          })}
          {error && <p className="settings-feedback settings-feedback-error settings-field-wide" role="alert">{error}</p>}
          {message && <p className="settings-feedback settings-feedback-success settings-field-wide" role="status">{message}</p>}
          {canEdit && (
            <div className="settings-actions settings-field-wide">
              <button className="settings-button" disabled={busy || !dirty} type="submit">
                {busy ? "Saving…" : "Save emails"}
              </button>
            </div>
          )}
        </form>
        <div className="email-preview">
          <p><strong>Preview with a made-up {kind === "customer_sign_in" ? "code" : "order"}</strong></p>
          <p>Subject: {preview.subject}</p>
          <iframe
            onLoad={fit}
            ref={frame}
            sandbox="allow-same-origin"
            srcDoc={preview.html}
            style={{ height }}
            tabIndex={-1}
            title="Email preview"
          />
        </div>
      </div>
    </section>
  );
}
