"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { StoreSettings } from "@/lib/settings-validation";

type Section = "store" | "storefront";

function useSectionSave(section: Section) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save(values: unknown) {
    if (busy) return;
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
      setMessage("Settings saved.");
      router.refresh();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "The settings could not be saved.",
      );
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

export function SettingsForms({
  initial,
  canManage,
}: {
  initial: StoreSettings;
  canManage: boolean;
}) {
  return (
    <>
      <StoreForm canManage={canManage} initial={initial.store} />
      <StorefrontForm canManage={canManage} initial={initial.storefront} />
    </>
  );
}
