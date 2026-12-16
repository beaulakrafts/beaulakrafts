"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { StoreSettings } from "@/lib/settings-validation";

type Section = keyof StoreSettings;

function useSectionSave(section: Section) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save(values: unknown, success = "Settings saved.") {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section, values }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error || "The settings could not be saved.");
      }
      setMessage(success);
      router.refresh();
      return true;
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "The settings could not be saved.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { busy, message, error, save };
}

function Feedback({ message, error }: { message: string; error: string }) {
  return (
    <>
      {message && (
        <p className="settings-feedback settings-feedback-success settings-field-wide" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="settings-feedback settings-feedback-error settings-field-wide" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function StoreForm({
  initial,
  canManage,
}: {
  initial: StoreSettings["store"];
  canManage: boolean;
}) {
  const [values, setValues] = useState(initial);
  const { busy, message, error, save } = useSectionSave("store");
  const set = (key: keyof typeof values) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  return (
    <section className="settings-card" aria-labelledby="settings-store-title">
      <header className="settings-card-header">
        <h2 id="settings-store-title">Store information</h2>
        <p>How your business appears to customers.</p>
      </header>
      <form
        className="settings-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save(values);
        }}
      >
        <Feedback error={error} message={message} />
        <div className="settings-field">
          <label htmlFor="store-name">Store name</label>
          <input disabled={!canManage} id="store-name" maxLength={80} onChange={(e) => set("name")(e.target.value)} required value={values.name} />
        </div>
        <div className="settings-field">
          <label htmlFor="store-email">Business email</label>
          <input disabled={!canManage} id="store-email" maxLength={254} onChange={(e) => set("email")(e.target.value)} type="email" value={values.email} />
        </div>
        <div className="settings-field">
          <label htmlFor="store-phone">Contact number</label>
          <input disabled={!canManage} id="store-phone" maxLength={20} onChange={(e) => set("phone")(e.target.value)} value={values.phone} />
        </div>
        <div className="settings-field settings-field-wide">
          <label htmlFor="store-address">Business address</label>
          <textarea disabled={!canManage} id="store-address" maxLength={300} onChange={(e) => set("address")(e.target.value)} rows={3} value={values.address} />
        </div>
        {canManage && (
          <div className="settings-actions settings-field-wide">
            <button className="settings-button" disabled={busy} type="submit">
              {busy ? "Saving…" : "Save store information"}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}

function StorefrontForm({
  initial,
  canManage,
}: {
  initial: StoreSettings["storefront"];
  canManage: boolean;
}) {
  const [values, setValues] = useState(initial);
  const { busy, message, error, save } = useSectionSave("storefront");
  const set = (key: keyof typeof values) => (value: string | boolean) =>
    setValues((current) => ({ ...current, [key]: value }));

  return (
    <section className="settings-card" aria-labelledby="settings-storefront-title">
      <header className="settings-card-header">
        <h2 id="settings-storefront-title">Storefront settings</h2>
        <p>Delivery charge, announcement bar, timezone and social links. Currency is INR.</p>
      </header>
      <form
        className="settings-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void save(values);
        }}
      >
        <Feedback error={error} message={message} />
        <div className="settings-field">
          <label htmlFor="storefront-delivery-fee">Delivery charge per order (₹)</label>
          <input aria-describedby="storefront-delivery-fee-note" disabled={!canManage} id="storefront-delivery-fee" inputMode="decimal" maxLength={8} onChange={(e) => set("deliveryFee")(e.target.value)} required value={values.deliveryFee} />
          <small id="storefront-delivery-fee-note">Added once to every order. Enter 0 for free delivery.</small>
        </div>
        <div className="settings-field">
          <label htmlFor="storefront-timezone">Store timezone</label>
          <input disabled={!canManage} id="storefront-timezone" onChange={(e) => set("timezone")(e.target.value)} required value={values.timezone} />
        </div>
        <div className="settings-field">
          <label htmlFor="storefront-announcement-visible">Announcement bar</label>
          <select
            disabled={!canManage}
            id="storefront-announcement-visible"
            onChange={(e) => set("announcementVisible")(e.target.value === "yes")}
            value={values.announcementVisible ? "yes" : "no"}
          >
            <option value="yes">Shown</option>
            <option value="no">Hidden</option>
          </select>
        </div>
        <div className="settings-field settings-field-wide">
          <label htmlFor="storefront-announcement">Announcement text</label>
          <input disabled={!canManage} id="storefront-announcement" maxLength={160} onChange={(e) => set("announcementText")(e.target.value)} value={values.announcementText} />
        </div>
        <div className="settings-field">
          <label htmlFor="storefront-contact">Contact link (https)</label>
          <input disabled={!canManage} id="storefront-contact" maxLength={200} onChange={(e) => set("contactUrl")(e.target.value)} value={values.contactUrl} />
        </div>
        <div className="settings-field">
          <label htmlFor="storefront-instagram">Instagram link (https)</label>
          <input disabled={!canManage} id="storefront-instagram" maxLength={200} onChange={(e) => set("instagramUrl")(e.target.value)} value={values.instagramUrl} />
        </div>
        <div className="settings-field">
          <label htmlFor="storefront-facebook">Facebook link (https)</label>
          <input disabled={!canManage} id="storefront-facebook" maxLength={200} onChange={(e) => set("facebookUrl")(e.target.value)} value={values.facebookUrl} />
        </div>
        {canManage && (
          <div className="settings-actions settings-field-wide">
            <button className="settings-button" disabled={busy} type="submit">
              {busy ? "Saving…" : "Save storefront settings"}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}

function ClosureForm({
  initial,
  canManage,
}: {
  initial: StoreSettings["closure"];
  canManage: boolean;
}) {
  const [closed, setClosed] = useState(initial.closed);
  const [text, setText] = useState(initial.message);
  const [savedText, setSavedText] = useState(initial.message);
  const { busy, message, error, save } = useSectionSave("closure");

  async function submit(next: boolean, success: string) {
    if (await save({ closed: next, message: text }, success)) {
      setClosed(next);
      setSavedText(text);
    }
  }

  return (
    <section className="settings-card" aria-labelledby="settings-closure-title">
      <header className="settings-card-header">
        <h2 id="settings-closure-title">Shop open or closed</h2>
        <p>Close the shop when you&apos;re busy or away. Customers see your message and can&apos;t order.</p>
      </header>
      <form
        className="settings-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (closed) {
            void submit(false, "The shop is open. Customers can order again.");
          } else if (window.confirm("Close the shop now? Customers will see your message instead of your products.")) {
            void submit(true, "The shop is closed. Customers now see your message.");
          }
        }}
      >
        <Feedback error={error} message={message} />
        <p className={`settings-shop-state settings-field-wide${closed ? " is-closed" : ""}`}>
          {closed ? "Your shop is closed" : "Your shop is open"}
        </p>
        <div className="settings-field settings-field-wide">
          <label htmlFor="closure-message">Message to customers</label>
          <textarea disabled={!canManage || busy} id="closure-message" maxLength={300} onChange={(e) => setText(e.target.value)} required rows={3} value={text} />
        </div>
        {canManage && (
          <div className="settings-actions settings-closure-actions settings-field-wide">
            {closed && text !== savedText && (
              <button className="settings-button settings-button-plain" disabled={busy || !text.trim()} onClick={() => void submit(true, "Your message was updated.")} type="button">
                Update message
              </button>
            )}
            <button className="settings-button" disabled={busy} type="submit">
              {busy ? "Saving…" : closed ? "Open the shop" : "Close the shop"}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}

export function SettingsForms({
  initial,
  canManage,
}: {
  initial: StoreSettings;
  canManage: boolean;
}) {
  return (
    <>
      <ClosureForm canManage={canManage} initial={initial.closure} />
      <StoreForm canManage={canManage} initial={initial.store} />
      <StorefrontForm canManage={canManage} initial={initial.storefront} />
    </>
  );
}
