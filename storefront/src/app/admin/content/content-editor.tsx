"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  HOMEPAGE_SECTION_LABELS,
  MAX_FEATURED_ITEMS,
  type HomepageContent,
  type HomepageSectionId,
} from "@/lib/content-validation";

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
};

type TextKey<T> = {
  [K in keyof T]: T[K] extends string ? K : never;
}[keyof T];

export function ContentEditor(props: Props) {
  const router = useRouter();
  const initial = props.draft ?? props.live;
  const [content, setContent] = useState<HomepageContent>(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [needsPublish, setNeedsPublish] = useState(props.hasUnpublishedChanges);

  const dirty = JSON.stringify(content) !== saved;
  const editable = props.canUpdate;

  function setText<S extends "promoBanner" | "hero" | "collections" | "bestsellers" | "gifting">(
    section: S,
    key: TextKey<HomepageContent[S]>,
    value: string,
  ) {
    setContent((current) => ({
      ...current,
      [section]: { ...current[section], [key]: value },
    }));
  }

  function setVisible(
    section: "promoBanner" | "collections" | "bestsellers" | "story" | "gifting" | "instagram",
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
    if (!window.confirm("Publish this draft to the live storefront homepage?")) return;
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
    <div className={`category-form-field${options.wide ? " category-form-wide" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {options.multiline ? (
        <textarea disabled={!editable} id={id} maxLength={options.max} onChange={(e) => onChange(e.target.value)} rows={3} value={value} />
      ) : (
        <input disabled={!editable} id={id} maxLength={options.max} onChange={(e) => onChange(e.target.value)} value={value} />
      )}
    </div>
  );

  const visibility = (
    section: "collections" | "bestsellers" | "story" | "gifting" | "instagram",
  ) => (
    <label className="category-form-field">
      <span>
        <input
          checked={content[section].visible}
          disabled={!editable}
          onChange={(e) => setVisible(section, e.target.checked)}
          type="checkbox"
        />{" "}
        Show this section
      </span>
    </label>
  );

  const picker = (
    section: "collections" | "bestsellers",
    key: "categoryIds" | "productIds",
    label: string,
    options: Option[],
  ) => {
    const selected = (content[section] as Record<string, unknown>)[key] as string[];
    return (
      <fieldset className="category-form-field category-form-wide">
        <legend>
          {label} (up to {MAX_FEATURED_ITEMS}; leave empty for automatic)
        </legend>
        {options.length === 0 && <p>None available.</p>}
        {options.map((option) => (
          <label key={option.id}>
            <input
              checked={selected.includes(option.id)}
              disabled={!editable || (!selected.includes(option.id) && selected.length >= MAX_FEATURED_ITEMS)}
              onChange={() => toggleId(section, key, option.id)}
              type="checkbox"
            />{" "}
            {option.name}
          </label>
        ))}
      </fieldset>
    );
  };

  const nameOf = (options: Option[], id: string) =>
    options.find((option) => option.id === id)?.name ?? "Unavailable";

  return (
    <>
      <p role="status">
        {props.hasPublished
          ? `Live content published ${props.publishedAt ? new Date(props.publishedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : ""}.`
          : "No content has been published. The storefront is using its built-in homepage text."}{" "}
        {needsPublish ? "There are unpublished changes." : ""}
      </p>

      <form className="fragrance-add-panel category-form" onSubmit={saveDraft}>
        {message && <p className="fragrance-success category-form-wide" role="status">{message}</p>}
        {error && <p className="fragrance-error category-form-wide" role="alert">{error}</p>}

        <h2 className="category-form-wide">Promotional banner</h2>
        <label className="category-form-field">
          <span>
            <input checked={content.promoBanner.visible} disabled={!editable} onChange={(e) => setVisible("promoBanner", e.target.checked)} type="checkbox" /> Show banner
          </span>
        </label>
        {field("promo-text", "Banner text", content.promoBanner.text, (v) => setText("promoBanner", "text", v), { max: 160, wide: true })}
        {field("promo-cta", "Button text", content.promoBanner.ctaText, (v) => setText("promoBanner", "ctaText", v), { max: 40 })}
        {field("promo-href", "Button link (/, # or https://)", content.promoBanner.ctaHref, (v) => setText("promoBanner", "ctaHref", v), { max: 200 })}

        <h2 className="category-form-wide">Hero</h2>
        {field("hero-eyebrow", "Eyebrow", content.hero.eyebrow, (v) => setText("hero", "eyebrow", v), { max: 80 })}
        {field("hero-heading", "Heading", content.hero.heading, (v) => setText("hero", "heading", v), { max: 120 })}
        {field("hero-description", "Description", content.hero.description, (v) => setText("hero", "description", v), { max: 400, multiline: true, wide: true })}
        {field("hero-cta", "Button text", content.hero.ctaText, (v) => setText("hero", "ctaText", v), { max: 40 })}
        {field("hero-link", "Link text", content.hero.secondaryCtaText, (v) => setText("hero", "secondaryCtaText", v), { max: 40 })}

        <h2 className="category-form-wide">Collections</h2>
        {visibility("collections")}
        {field("collections-eyebrow", "Eyebrow", content.collections.eyebrow, (v) => setText("collections", "eyebrow", v), { max: 80 })}
        {field("collections-heading", "Heading", content.collections.heading, (v) => setText("collections", "heading", v), { max: 120 })}
        {field("collections-intro", "Description", content.collections.intro, (v) => setText("collections", "intro", v), { max: 400, multiline: true, wide: true })}
        {picker("collections", "categoryIds", "Featured categories", props.categories)}

        <h2 className="category-form-wide">Bestsellers</h2>
        {visibility("bestsellers")}
        {field("bestsellers-eyebrow", "Eyebrow", content.bestsellers.eyebrow, (v) => setText("bestsellers", "eyebrow", v), { max: 80 })}
        {field("bestsellers-heading", "Heading", content.bestsellers.heading, (v) => setText("bestsellers", "heading", v), { max: 120 })}
        {field("bestsellers-intro", "Description", content.bestsellers.intro, (v) => setText("bestsellers", "intro", v), { max: 400, multiline: true, wide: true })}
        {picker("bestsellers", "productIds", "Featured products", props.products)}

        <h2 className="category-form-wide">Gifting</h2>
        {visibility("gifting")}
        {field("gifting-eyebrow", "Eyebrow", content.gifting.eyebrow, (v) => setText("gifting", "eyebrow", v), { max: 80 })}
        {field("gifting-heading", "Heading", content.gifting.heading, (v) => setText("gifting", "heading", v), { max: 120 })}
        {field("gifting-intro", "Description", content.gifting.intro, (v) => setText("gifting", "intro", v), { max: 400, multiline: true, wide: true })}
        {field("gifting-cta", "Button text", content.gifting.ctaText, (v) => setText("gifting", "ctaText", v), { max: 40 })}

        <h2 className="category-form-wide">Other sections</h2>
        <div className="category-form-wide">
          <p>Our story</p>
          {visibility("story")}
          <p>Studio / Instagram</p>
          {visibility("instagram")}
        </div>

        <h2 className="category-form-wide">Section order</h2>
        <ol className="category-form-wide">
          {content.sectionOrder.map((id, index) => (
            <li key={id}>
              {HOMEPAGE_SECTION_LABELS[id]}{" "}
              <button aria-label={`Move ${HOMEPAGE_SECTION_LABELS[id]} up`} className="fragrance-action-button" disabled={!editable || index === 0} onClick={() => move(id, -1)} type="button">↑</button>{" "}
              <button aria-label={`Move ${HOMEPAGE_SECTION_LABELS[id]} down`} className="fragrance-action-button" disabled={!editable || index === content.sectionOrder.length - 1} onClick={() => move(id, 1)} type="button">↓</button>
            </li>
          ))}
        </ol>

        <div className="category-form-actions category-form-wide">
          {editable && (
            <button className="product-button product-button-primary" disabled={busy || !dirty} type="submit">
              {busy ? "Working…" : "Save draft"}
            </button>
          )}
          {editable && dirty && (
            <button className="fragrance-action-button" onClick={() => setContent(JSON.parse(saved) as HomepageContent)} type="button">
              Discard unsaved changes
            </button>
          )}
          {props.canPublish && (
            <button
              className="product-button product-button-primary"
              disabled={busy || dirty || !needsPublish}
              onClick={() => void publish()}
              type="button"
            >
              Publish to storefront
            </button>
          )}
          {dirty && <span>Save the draft before publishing.</span>}
        </div>
      </form>

      <section className="fragrance-list-panel" aria-label="Preview">
        <h2>Preview (this draft, not live)</h2>
        {content.promoBanner.visible && (
          <p>
            <strong>{content.promoBanner.text}</strong>
            {content.promoBanner.ctaText ? ` — [${content.promoBanner.ctaText}]` : ""}
          </p>
        )}
        <div>
          <small>{content.hero.eyebrow}</small>
          <h3>{content.hero.heading}</h3>
          <p>{content.hero.description}</p>
          <p>
            [{content.hero.ctaText}] · {content.hero.secondaryCtaText} →
          </p>
        </div>
        {content.sectionOrder.map((id) => {
          if (!content[id].visible) {
            return (
              <p key={id}>
                <em>{HOMEPAGE_SECTION_LABELS[id]} — hidden</em>
              </p>
            );
          }
          if (id === "collections") {
            const ids = content.collections.categoryIds;
            return (
              <div key={id}>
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
              <div key={id}>
                <small>{content.bestsellers.eyebrow}</small>
                <h3>{content.bestsellers.heading}</h3>
                <p>{content.bestsellers.intro}</p>
                <p>Products: {ids.length ? ids.map((x) => nameOf(props.products, x)).join(", ") : "automatic (first eight)"}</p>
              </div>
            );
          }
          if (id === "gifting") {
            return (
              <div key={id}>
                <small>{content.gifting.eyebrow}</small>
                <h3>{content.gifting.heading}</h3>
                <p>{content.gifting.intro}</p>
                <p>[{content.gifting.ctaText}]</p>
              </div>
            );
          }
          return (
            <p key={id}>
              <em>{HOMEPAGE_SECTION_LABELS[id]} — shown with its standard content</em>
            </p>
          );
        })}
      </section>
    </>
  );
}
