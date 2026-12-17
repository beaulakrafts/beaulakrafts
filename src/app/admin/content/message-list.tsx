"use client";

import { useState } from "react";
import { MAX_ANNOUNCEMENTS, WHATSAPP_LINK, type AnnouncementMessage } from "@/lib/content-validation";

function LinkField({
  id,
  href,
  disabled,
  onChange,
}: {
  id: string;
  href: string;
  disabled: boolean;
  onChange: (href: string) => void;
}) {
  // Keeps the address box open while it is still empty.
  const [typing, setTyping] = useState(false);
  const kind = href === WHATSAPP_LINK ? "whatsapp" : href || typing ? "address" : "none";
  return (
    <>
      <div className="settings-field">
        <label htmlFor={`${id}-kind`}>When tapped</label>
        <select
          disabled={disabled}
          id={`${id}-kind`}
          onChange={(e) => {
            setTyping(e.target.value === "address");
            onChange(e.target.value === "whatsapp" ? WHATSAPP_LINK : "");
          }}
          value={kind}
        >
          <option value="none">Nothing (text only)</option>
          <option value="whatsapp">Open WhatsApp</option>
          <option value="address">Open a page</option>
        </select>
      </div>
      {kind === "address" && (
        <div className="settings-field">
          <label htmlFor={`${id}-href`}>Page address (/shop or https://)</label>
          <input disabled={disabled} id={`${id}-href`} maxLength={200} onChange={(e) => onChange(e.target.value)} value={href} />
        </div>
      )}
    </>
  );
}

// The top bar messages, for the normal shop and for a season.
export function MessageList({
  disabled,
  idPrefix,
  messages,
  onChange,
}: {
  disabled: boolean;
  idPrefix: string;
  messages: AnnouncementMessage[];
  onChange: (messages: AnnouncementMessage[]) => void;
}) {
  const change = (index: number, values: Partial<AnnouncementMessage>) =>
    onChange(messages.map((item, i) => (i === index ? { ...item, ...values } : item)));
  return (
    <>
      {messages.map((item, index) => (
        <fieldset className="content-repeat" key={`${index}-${messages.length}`}>
          <legend>Message {index + 1}</legend>
          <div className="settings-form">
            <div className="settings-field settings-field-wide">
              <label htmlFor={`${idPrefix}-${index}`}>Text</label>
              <input disabled={disabled} id={`${idPrefix}-${index}`} maxLength={80} onChange={(e) => change(index, { text: e.target.value })} value={item.text} />
            </div>
            <LinkField disabled={disabled} href={item.href} id={`${idPrefix}-${index}`} onChange={(href) => change(index, { href })} />
          </div>
          {!disabled && (
            <button
              aria-label={`Remove message ${index + 1}`}
              className="settings-button-secondary"
              disabled={messages.length === 1}
              onClick={() => onChange(messages.filter((_, i) => i !== index))}
              type="button"
            >
              Remove
            </button>
          )}
        </fieldset>
      ))}
      {!disabled && messages.length < MAX_ANNOUNCEMENTS && (
        <button className="settings-button-secondary" onClick={() => onChange([...messages, { text: "", href: "" }])} type="button">
          Add a message
        </button>
      )}
    </>
  );
}
