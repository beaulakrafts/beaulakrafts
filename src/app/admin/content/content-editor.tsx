"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { UspIcon } from "@/components/usp-icon";
import {
  HOMEPAGE_SECTION_LABELS,
  MAX_FEATURED_ITEMS,
  USP_ICON_LABELS,
  type HomepageContent,
  type HomepageSectionId,
  type UspIconId,
  type UspItem,
} from "@/lib/content-validation";
import { Card } from "../_components/ui/card";
import { ConfirmModal } from "../_components/ui/confirm-modal";
import { PageHeader } from "../_components/ui/page-header";
import { SaveBar } from "../_components/ui/save-bar";
import { StatusBadge } from "../_components/ui/status-badge";
import { Toast } from "../_components/ui/toast";
import { ImagePicker } from "../images/image-picker";
import { FaqList } from "./faq-list";
import { MessageList } from "./message-list";

type Option = { id: string; name: string };

type Props = {
  live: HomepageContent;
  draft: HomepageContent | null;
  hasPublished: boolean;
  publishedAt: string | null;
  draftUpdatedAt: string | null;
  hasUnpublishedChanges: boolean;
  categories: Option[];
  products: Option[];
  canUpdate: boolean;
  canPublish: boolean;
  heroImageUrl: string | null;
  heroMobileImageUrl: string | null;
};

type HeroPhotoKey = "imageId" | "mobileImageId";

type TextKey<T> = {
  [K in keyof T]: T[K] extends string ? K : never;
}[keyof T];

const formatDate = (value: string | null) =>
  value
    ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
    : "Never";

export function ContentEditor(props: Props) {
  const router = useRouter();
  const initial = props.draft ?? props.live;
  const [content, setContent] = useState<HomepageContent>(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [needsPublish, setNeedsPublish] = useState(props.hasUnpublishedChanges);
  // Photo addresses by Images id, so Discard shows the right photo again.
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({
    ...(initial.hero.imageId && props.heroImageUrl ? { [initial.hero.imageId]: props.heroImageUrl } : {}),
    ...(initial.hero.mobileImageId && props.heroMobileImageUrl
      ? { [initial.hero.mobileImageId]: props.heroMobileImageUrl }
      : {}),
  });
  // Which hero photo the Images window is choosing, if it is open.
  const [picking, setPicking] = useState<HeroPhotoKey | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const dirty = JSON.stringify(content) !== saved;
  const editable = props.canUpdate;

  function setText<S extends "promoBanner" | "hero" | "story" | "collections" | "bestsellers" | "faq">(
    section: S,
    key: TextKey<HomepageContent[S]>,
    value: string,
  ) {
    setContent((current) => ({
      ...current,
      [section]: { ...current[section], [key]: value },
    }));
  }

  function setUspAt(index: number, change: Partial<UspItem>) {
    setContent((current) => ({
      ...current,
      usp: {
        ...current.usp,
        items: current.usp.items.map((item, i) => (i === index ? { ...item, ...change } : item)),
      },
    }));
  }

  function setVisible(
    section: "usp" | "promoBanner" | "collections" | "bestsellers" | "instagram" | "faq",
    visible: boolean,
  ) {
    setContent((current) => ({
      ...current,
      [section]: { ...current[section], visible },
    }));
  }

  function toggleId(
    section: "collections" | "bestsellers",
    key: "categoryIds" | "productIds",
    id: string,
  ) {
    setContent((current) => {
      const list = (current[section] as Record<string, unknown>)[key] as string[];
      const next = list.includes(id)
        ? list.filter((item) => item !== id)
        : [...list, id];
      return { ...current, [section]: { ...current[section], [key]: next } };
    });
  }

  function move(id: HomepageSectionId, delta: -1 | 1) {
    setContent((current) => {
      const order = [...current.sectionOrder];
      const index = order.indexOf(id);
      const target = index + delta;
      if (target < 0 || target >= order.length) return current;
      [order[index], order[target]] = [order[target], order[index]];
      return { ...current, sectionOrder: order };
    });
  }

  async function request(url: string, method: string, body?: unknown) {
    const response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(result.error || "The request failed.");
  }

  async function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (busy || !editable) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await request("/api/admin/content", "PUT", content);
      setSaved(JSON.stringify(content));
      setNeedsPublish(JSON.stringify(content) !== JSON.stringify(props.live) || !props.hasPublished);
      setMessage("Draft saved. The storefront has not changed.");
      router.refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The draft could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (busy || dirty) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await request("/api/admin/content/publish", "POST");
      setNeedsPublish(false);
      setMessage("Published. The storefront homepage now shows this content.");
      router.refresh();
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : "The draft could not be published.");
    } finally {
      setBusy(false);
    }
  }

  const field = (
    id: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    options: { max: number; multiline?: boolean; wide?: boolean },
  ) => (
    <div className={`settings-field${options.wide ? " settings-field-wide" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {options.multiline ? (
        <textarea disabled={!editable} id={id} maxLength={options.max} onChange={(e) => onChange(e.target.value)} rows={3} value={value} />
      ) : (
        <input disabled={!editable} id={id} maxLength={options.max} onChange={(e) => onChange(e.target.value)} value={value} />
      )}
    </div>
  );

  const photoField = (key: HeroPhotoKey, label: string, emptyNote: string, sizeNote: string) => {
    const id = content.hero[key];
    const phone = key === "mobileImageId";
    return (
      <div className={`settings-field settings-field-wide season-photo hero-photo-field${phone ? " hero-photo-field-phone" : ""}`}>
        <span className="season-photo-label">{label}</span>
        {id && photoUrls[id] ? (
          <Image alt="" height={120} src={photoUrls[id]} unoptimized width={phone ? 160 : 288} />
        ) : (
          <p className="settings-note">{emptyNote}</p>
        )}
        <p className="settings-note">{sizeNote}</p>
        {editable && (
          <div className="season-photo-actions">
            <button className="ui-button" onClick={() => setPicking(key)} type="button">
              Choose from Images
            </button>
            {id && (
              <button
                className="ui-button"
                onClick={() => setContent((current) => ({ ...current, hero: { ...current.hero, [key]: "" } }))}
                type="button"
              >
                Remove photo
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const toggle = (
    label: string,
    checked: boolean,
    onChange: (checked: boolean) => void,
  ) => (
    <label className="content-toggle settings-field-wide">
      <input
        checked={checked}
        disabled={!editable}
        onChange={(e) => onChange(e.target.checked)}
        type="checkbox"
      />
      <span>{label}</span>
    </label>
  );

  const visibility = (
    section: "collections" | "bestsellers" | "instagram",
    label = "Show this section",
  ) => toggle(label, content[section].visible, (v) => setVisible(section, v));

  const picker = (
    section: "collections" | "bestsellers",
    key: "categoryIds" | "productIds",
    label: string,
    options: Option[],
  ) => {
    const selected = (content[section] as Record<string, unknown>)[key] as string[];
    return (
      <fieldset className="content-picker settings-field-wide">
        <legend>{label}</legend>
        <p className="settings-note">
          Choose up to {MAX_FEATURED_ITEMS}. Leave empty for automatic selection.
          {" "}
          <strong>{selected.length}</strong> selected.
        </p>
        {options.length === 0 && <p className="settings-note">None available.</p>}
        <div className="content-picker-options">
          {options.map((option) => (
            <label key={option.id}>
              <input
                checked={selected.includes(option.id)}
                disabled={!editable || (!selected.includes(option.id) && selected.length >= MAX_FEATURED_ITEMS)}
                onChange={() => toggleId(section, key, option.id)}
                type="checkbox"
              />
              <span>{option.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  };

  const nameOf = (options: Option[], id: string) =>
    options.find((option) => option.id === id)?.name ?? "Unavailable";

  const status = !props.hasPublished
    ? { label: "Not published", tone: "neutral" as const }
    : needsPublish
      ? { label: "Unpublished changes", tone: "warning" as const }
      : { label: "Published", tone: "success" as const };

  const anchorFor = (id: HomepageSectionId) =>
    id === "instagram" ? "content-other" : `content-${id}`;

  const overviewRows: {
    key: string;
    label: string;
    type: string;
    shown: boolean | null;
    href: string;
  }[] = [
    { key: "announcement", label: "Top bar messages", type: "Every shop page", shown: null, href: "#content-announcement" },
    { key: "promo", label: "Promotional banner", type: "Banner", shown: content.promoBanner.visible, href: "#content-promo" },
    { key: "hero", label: "Hero", type: "Hero", shown: null, href: "#content-hero" },
    ...content.sectionOrder.map((id) => ({
      key: id,
      label: HOMEPAGE_SECTION_LABELS[id],
      type: "Section",
      shown: content[id].visible,
      href: `#${anchorFor(id)}`,
    })),
    { key: "usp", label: "Selling points", type: "Strip near the bottom", shown: content.usp.visible, href: "#content-usp" },
    { key: "faq", label: "Questions (FAQ)", type: "Above the footer", shown: content.faq.visible, href: "#content-faq" },
    { key: "story", label: "Our Story page", type: "Its own page", shown: null, href: "#content-story" },
  ];

  const isEmpty = !props.hasPublished && !props.draft;

  return (
    <>
      <PageHeader
        action={props.canPublish ? (
          <button
            className="ui-button ui-button-primary"
            disabled={busy || dirty || !needsPublish}
            onClick={() => setConfirmPublish(true)}
            type="button"
          >
            Publish to storefront
          </button>
        ) : undefined}
        description="What shoppers see: the top bar, homepage sections and Our Story."
        title="Website Content"
      >
        <p className="ui-badge-row">
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          <span className="ui-muted">
            {dirty
              ? "You have unsaved changes. Save the draft before publishing."
              : needsPublish
                ? "The draft differs from the live storefront."
                : "The draft matches the live storefront."}
          </span>
        </p>
      </PageHeader>
      {error && <p className="settings-banner settings-banner-error" role="alert">{error}</p>}
      <Toast message={message} onClose={() => setMessage("")} />

      <Card
        description="Edit as a draft, preview, then publish. Nothing changes on the storefront until you publish."
        id="content-overview"
        title="Homepage content"
      >

        <div className="settings-tiles">
          <div className="settings-tile">
            <span>Last published</span>
            <strong>{formatDate(props.publishedAt)}</strong>
            <small>{props.hasPublished ? "Live on the storefront" : "Storefront uses its built-in text"}</small>
          </div>
          <div className="settings-tile">
            <span>Draft last saved</span>
            <strong>{formatDate(props.draftUpdatedAt)}</strong>
            <small>{props.draft ? "Draft exists" : "No draft saved yet"}</small>
          </div>
        </div>

        {isEmpty && (
          <div className="content-empty">
            <h3>No homepage content has been saved yet</h3>
            <p>
              The storefront is showing its built-in homepage text. Start a draft
              to customise the banner, hero and sections.
            </p>
            {editable && (
              <a className="ui-button" href="#content-promo">
                Start your first draft
              </a>
            )}
          </div>
        )}

        <ul className="content-list" aria-label="Homepage content sections">
          {overviewRows.map((row, index) => (
            <li key={row.key}>
              <span className="content-list-main">
                <strong>{row.label}</strong>
                <small>{row.type}</small>
              </span>
              <span
                className={`content-pill${row.shown === false ? " content-pill-off" : ""}`}
              >
                {row.key === "announcement" ? "Show or hide in Settings" : row.shown === null ? "Always shown" : row.shown ? "Shown" : "Hidden"}
              </span>
              <span className="content-list-position">
                {index >= 5 ? `Position ${index - 4}` : ""}
              </span>
              <a className="ui-button ui-button-small" href={row.href}>
                {editable ? "Edit" : "View"}
              </a>
            </li>
          ))}
        </ul>
      </Card>

      <form className="content-form" onSubmit={saveDraft} ref={form}>

        <Card id="content-announcement" title="Top bar messages" description="Shown one at a time at the top of every shop page, changing every 4 seconds.">
          <p className="settings-note content-repeat-note">
            Write {"{delivery}"} where you want your delivery charge to appear. It always matches Settings.
            A message that opens a category page stays hidden until that category has a product to buy.
          </p>
          <MessageList
            disabled={!editable}
            idPrefix="announcement"
            messages={content.announcement.messages}
            onChange={(messages) => setContent((current) => ({ ...current, announcement: { messages } }))}
          />
        </Card>

        <Card id="content-promo" title="Promotional banner" description="Optional strip shown above the header.">
          <div className="settings-form">
            {toggle("Show banner", content.promoBanner.visible, (v) => setVisible("promoBanner", v))}
            {field("promo-text", "Banner text", content.promoBanner.text, (v) => setText("promoBanner", "text", v), { max: 160, wide: true })}
            {field("promo-cta", "Button text", content.promoBanner.ctaText, (v) => setText("promoBanner", "ctaText", v), { max: 40 })}
            {field("promo-href", "Button link (/, # or https://)", content.promoBanner.ctaHref, (v) => setText("promoBanner", "ctaHref", v), { max: 200 })}
          </div>
        </Card>

        <Card id="content-hero" title="Hero" description="The first thing visitors see.">
          <div className="settings-form">
            {field("hero-eyebrow", "Eyebrow", content.hero.eyebrow, (v) => setText("hero", "eyebrow", v), { max: 80 })}
            {field("hero-heading", "Heading", content.hero.heading, (v) => setText("hero", "heading", v), { max: 120 })}
            {field("hero-description", "Description", content.hero.description, (v) => setText("hero", "description", v), { max: 400, multiline: true, wide: true })}
            {field("hero-cta", "Button text", content.hero.ctaText, (v) => setText("hero", "ctaText", v), { max: 40 })}
            {photoField("imageId", "Photo", "No photo chosen, so the hero shows your first bestseller's photo.",
              "Best size: 1600 × 650 pixels, a wide photo, as a JPG under 300 KB. Keep the candles in the right half: on computers the words sit on the left, and phones show only the right part of the photo unless you choose a phone photo below. A little of the top and bottom may be cut off on computers.")}
            {photoField("mobileImageId", "Phone photo (optional)", "No phone photo chosen, so phones show the right part of the photo above.",
              "Best size: 1200 × 1600 pixels, an upright photo (3 by 4), as a JPG under 300 KB. On phones the words sit on the bottom part of the photo, so keep the candles in the top half.")}
            {(content.hero.imageId || content.hero.mobileImageId) &&
              field("hero-image-alt", "Describe the photo (for people who cannot see it)", content.hero.imageAlt, (v) => setText("hero", "imageAlt", v), { max: 160, wide: true })}
          </div>
        </Card>

        <Card id="content-usp" title="Selling points" description="The strip of four points above the footer.">
          <div className="settings-form">
            {toggle("Show this strip", content.usp.visible, (v) => setVisible("usp", v))}
          </div>
          {content.usp.items.map((item, index) => (
            <fieldset className="content-repeat" key={index}>
              <legend><UspIcon icon={item.icon} /> Point {index + 1}</legend>
              <div className="settings-form">
                {field(`usp-heading-${index}`, "Heading", item.heading, (v) => setUspAt(index, { heading: v }), { max: 40 })}
                <div className="settings-field">
                  <label htmlFor={`usp-icon-${index}`}>Icon</label>
                  <select disabled={!editable} id={`usp-icon-${index}`} onChange={(e) => setUspAt(index, { icon: e.target.value as UspIconId })} value={item.icon}>
                    {Object.entries(USP_ICON_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </div>
                {field(`usp-text-${index}`, "Text", item.text, (v) => setUspAt(index, { text: v }), { max: 120, wide: true })}
              </div>
            </fieldset>
          ))}
        </Card>

        <Card id="content-faq" title="Questions (FAQ)" description="Questions and answers above the footer. Shoppers tap a question to see its answer.">
          <p className="settings-note content-repeat-note">
            Write {"{delivery}"} where you want your delivery charge to appear. It always matches Settings.
            Your WhatsApp and email links are added after the closing line automatically.
          </p>
          <div className="settings-form">
            {toggle("Show this section", content.faq.visible, (v) => setVisible("faq", v))}
            {field("faq-heading", "Heading", content.faq.heading, (v) => setText("faq", "heading", v), { max: 80 })}
            {field("faq-help", "Closing line (optional)", content.faq.helpText, (v) => setText("faq", "helpText", v), { max: 160, wide: true })}
          </div>
          <FaqList
            disabled={!editable}
            items={content.faq.items}
            onChange={(items) => setContent((current) => ({ ...current, faq: { ...current.faq, items } }))}
          />
        </Card>

        <Card id="content-story" title="Our Story page" description="A page of its own, opened from the menu.">
          <div className="settings-form">
            {field("story-eyebrow", "Small label", content.story.eyebrow, (v) => setText("story", "eyebrow", v), { max: 80 })}
            {field("story-heading", "Heading", content.story.heading, (v) => setText("story", "heading", v), { max: 120 })}
            {field("story-text", "Text (leave an empty line between paragraphs)", content.story.text, (v) => setText("story", "text", v), { max: 5000, multiline: true, wide: true })}
          </div>
        </Card>

        <Card id="content-collections" title="Collections" description="Featured categories on the homepage.">
          <div className="settings-form">
            {visibility("collections")}
            {field("collections-eyebrow", "Eyebrow", content.collections.eyebrow, (v) => setText("collections", "eyebrow", v), { max: 80 })}
            {field("collections-heading", "Heading", content.collections.heading, (v) => setText("collections", "heading", v), { max: 120 })}
            {field("collections-intro", "Description", content.collections.intro, (v) => setText("collections", "intro", v), { max: 400, multiline: true, wide: true })}
            {picker("collections", "categoryIds", "Featured categories", props.categories)}
          </div>
        </Card>

        <Card id="content-bestsellers" title="Bestsellers" description="Featured products on the homepage.">
          <div className="settings-form">
            {visibility("bestsellers")}
            {field("bestsellers-eyebrow", "Eyebrow", content.bestsellers.eyebrow, (v) => setText("bestsellers", "eyebrow", v), { max: 80 })}
            {field("bestsellers-heading", "Heading", content.bestsellers.heading, (v) => setText("bestsellers", "heading", v), { max: 120 })}
            {field("bestsellers-intro", "Description", content.bestsellers.intro, (v) => setText("bestsellers", "intro", v), { max: 400, multiline: true, wide: true })}
            {picker("bestsellers", "productIds", "Featured products", props.products)}
          </div>
        </Card>

        <Card id="content-other" title="Studio / Instagram" description="Shows photos of the first products in your shop.">
          <div className="settings-form">
            {visibility("instagram", "Show “Studio / Instagram”")}
          </div>
        </Card>

        <Card id="content-order" title="Section order" description="Controls the order sections appear on the homepage.">
          <ol className="content-order">
            {content.sectionOrder.map((id, index) => (
              <li key={id}>
                <span className="content-order-index">{index + 1}</span>
                <span className="content-order-label">{HOMEPAGE_SECTION_LABELS[id]}</span>
                <button aria-label={`Move ${HOMEPAGE_SECTION_LABELS[id]} up`} className="ui-button ui-button-small" disabled={!editable || index === 0} onClick={() => move(id, -1)} type="button">↑</button>
                <button aria-label={`Move ${HOMEPAGE_SECTION_LABELS[id]} down`} className="ui-button ui-button-small" disabled={!editable || index === content.sectionOrder.length - 1} onClick={() => move(id, 1)} type="button">↓</button>
              </li>
            ))}
          </ol>
        </Card>

        {editable && (
          <SaveBar
            message={busy ? "Saving…" : "Unsaved changes"}
            onDiscard={() => setContent(JSON.parse(saved) as HomepageContent)}
            onSave={() => form.current?.requestSubmit()}
            saveLabel="Save draft"
            saving={busy}
            visible={dirty}
          />
        )}
      </form>

      <Card description="This draft only. It is not live." id="content-preview" title="Preview">
        <div className="content-preview">
          <p className="content-preview-banner">
            {content.announcement.messages.map(({ text }) => text).join("  |  ")}
          </p>
          {content.promoBanner.visible && (
            <p className="content-preview-banner">
              <strong>{content.promoBanner.text}</strong>
              {content.promoBanner.ctaText ? ` — [${content.promoBanner.ctaText}]` : ""}
            </p>
          )}
          <div className="content-preview-block">
            <small>{content.hero.eyebrow}</small>
            <h3>{content.hero.heading}</h3>
            <p>{content.hero.description}</p>
            <p>
              [{content.hero.ctaText}]
            </p>
          </div>
          {content.sectionOrder.map((id) => {
            if (!content[id].visible) {
              return (
                <p className="content-preview-muted" key={id}>
                  {HOMEPAGE_SECTION_LABELS[id]} — hidden
                </p>
              );
            }
            if (id === "collections") {
              const ids = content.collections.categoryIds;
              return (
                <div className="content-preview-block" key={id}>
                  <small>{content.collections.eyebrow}</small>
                  <h3>{content.collections.heading}</h3>
                  <p>{content.collections.intro}</p>
                  <p>Categories: {ids.length ? ids.map((x) => nameOf(props.categories, x)).join(", ") : "automatic (first four)"}</p>
                </div>
              );
            }
            if (id === "bestsellers") {
              const ids = content.bestsellers.productIds;
              return (
                <div className="content-preview-block" key={id}>
                  <small>{content.bestsellers.eyebrow}</small>
                  <h3>{content.bestsellers.heading}</h3>
                  <p>{content.bestsellers.intro}</p>
                  <p>Products: {ids.length ? ids.map((x) => nameOf(props.products, x)).join(", ") : "automatic (first eight)"}</p>
                </div>
              );
            }
            return (
              <p className="content-preview-muted" key={id}>
                {HOMEPAGE_SECTION_LABELS[id]} — shown with its standard content
              </p>
            );
          })}
          {content.usp.visible ? (
            <div className="content-preview-block">
              {content.usp.items.map(({ heading, text }, index) => (
                <p key={index}><strong>{heading}:</strong> {text}</p>
              ))}
            </div>
          ) : (
            <p className="content-preview-muted">Selling points — hidden</p>
          )}
          {content.faq.visible && content.faq.items.length > 0 ? (
            <div className="content-preview-block">
              <h3>{content.faq.heading}</h3>
              {content.faq.items.map(({ question, answer }, index) => (
                <p key={index}><strong>{question}</strong> {answer}</p>
              ))}
              {content.faq.helpText && <p>{content.faq.helpText}</p>}
            </div>
          ) : (
            <p className="content-preview-muted">Questions (FAQ) — hidden</p>
          )}
        </div>
      </Card>
      <ConfirmModal
        confirmLabel="Publish"
        onCancel={() => setConfirmPublish(false)}
        onConfirm={() => {
          setConfirmPublish(false);
          void publish();
        }}
        open={confirmPublish}
        title="Publish this draft?"
      >
        The live storefront homepage will show this content straight away.
      </ConfirmModal>
      {picking && (
        <ImagePicker
          limit={1}
          onChoose={([image]) => {
            setPhotoUrls((current) => ({ ...current, [image.id]: image.url }));
            setContent((current) => ({ ...current, hero: { ...current.hero, [picking]: image.id } }));
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
          usedIds={[]}
        />
      )}
    </>
  );
}
