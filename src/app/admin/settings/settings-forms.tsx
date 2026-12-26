"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import type { StoreSettings } from "@/lib/settings-validation";
import { Card } from "../_components/ui/card";
import { ConfirmModal } from "../_components/ui/confirm-modal";
import { SaveBar } from "../_components/ui/save-bar";
import { Toast } from "../_components/ui/toast";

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

  return { busy, message, error, save, clearMessage: () => setMessage("") };
}

// Errors stay beside the form; success pops up as a short message.
function Feedback({ message, error, onClose }: { message: string; error: string; onClose: () => void }) {
  return (
    <>
      <Toast message={message} onClose={onClose} />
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
  const [saved, setSaved] = useState(initial);
  const form = useRef<HTMLFormElement>(null);
  const { busy, message, error, save, clearMessage } = useSectionSave("store");
  const set = (key: keyof typeof values) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));
  const dirty = JSON.stringify(values) !== JSON.stringify(saved);

  return (
    <Card description="How your business appears to customers." id="settings-store" title="Store information">
      <form
        className="settings-form"
        onSubmit={async (event: FormEvent) => {
          event.preventDefault();
          if (await save(values)) setSaved(values);
        }}
        ref={form}
      >
        <Feedback error={error} message={message} onClose={clearMessage} />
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
          <SaveBar
            message={busy ? "Saving…" : "Unsaved changes"}
            onDiscard={() => setValues(saved)}
            onSave={() => form.current?.requestSubmit()}
            saveLabel="Save store information"
            saving={busy}
            visible={dirty || busy}
          />
        )}
      </form>
    </Card>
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
  const [saved, setSaved] = useState(initial);
  const form = useRef<HTMLFormElement>(null);
  const { busy, message, error, save, clearMessage } = useSectionSave("storefront");
  const set = (key: keyof typeof values) => (value: string | boolean) =>
    setValues((current) => ({ ...current, [key]: value }));
  const dirty = JSON.stringify(values) !== JSON.stringify(saved);

  return (
    <Card
      description="Delivery charge, announcement bar, timezone and social links. Currency is INR."
      id="settings-storefront"
      title="Storefront settings"
    >
      <form
        className="settings-form"
        onSubmit={async (event: FormEvent) => {
          event.preventDefault();
          if (await save(values)) setSaved(values);
        }}
        ref={form}
      >
        <Feedback error={error} message={message} onClose={clearMessage} />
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
            aria-describedby="storefront-announcement-note"
            disabled={!canManage}
            id="storefront-announcement-visible"
            onChange={(e) => set("announcementVisible")(e.target.value === "yes")}
            value={values.announcementVisible ? "yes" : "no"}
          >
            <option value="yes">Shown</option>
            <option value="no">Hidden</option>
          </select>
          <small id="storefront-announcement-note">Edit the messages in Website Content.</small>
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
          <SaveBar
            message={busy ? "Saving…" : "Unsaved changes"}
            onDiscard={() => setValues(saved)}
            onSave={() => form.current?.requestSubmit()}
            saveLabel="Save storefront settings"
            saving={busy}
            visible={dirty || busy}
          />
        )}
      </form>
    </Card>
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
  const [confirmClose, setConfirmClose] = useState(false);
  const { busy, message, error, save, clearMessage } = useSectionSave("closure");

  async function submit(next: boolean, success: string) {
    if (await save({ closed: next, message: text }, success)) {
      setClosed(next);
      setSavedText(text);
    }
  }

  return (
    <Card
      description={<>Close the shop when you&apos;re busy or away. Customers see your message and can&apos;t order.</>}
      id="settings-closure"
      title="Shop open or closed"
    >
      <form
        className="settings-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (closed) {
            void submit(false, "The shop is open. Customers can order again.");
          } else {
            setConfirmClose(true);
          }
        }}
      >
        <Feedback error={error} message={message} onClose={clearMessage} />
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
              <button className="ui-button" disabled={busy || !text.trim()} onClick={() => void submit(true, "Your message was updated.")} type="button">
                Update message
              </button>
            )}
            <button
              className={closed ? "ui-button ui-button-primary" : "ui-button ui-button-critical"}
              disabled={busy}
              type="submit"
            >
              {busy ? "Saving…" : closed ? "Open the shop" : "Close the shop"}
            </button>
          </div>
        )}
      </form>
      <ConfirmModal
        cancelLabel="Keep shop open"
        confirmLabel="Close the shop"
        danger
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => {
          setConfirmClose(false);
          void submit(true, "The shop is closed. Customers now see your message.");
        }}
        open={confirmClose}
        title="Close the shop now?"
      >
        Customers will see your message instead of your products.
      </ConfirmModal>
    </Card>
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
