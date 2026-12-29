"use client";

import { useRef, useState, type FormEvent } from "react";
import {
  LANDING_PATH,
  MAX_LANDING_PAGES,
  MAX_LANDING_PRODUCTS,
  MAX_LANDING_QUESTIONS,
  hasConfirmNotes,
  type LandingPage,
} from "@/lib/landing-pages";
import { Card } from "../_components/ui/card";
import { SaveBar } from "../_components/ui/save-bar";
import { Toast } from "../_components/ui/toast";

type Option = { id: string; name: string };

const EMPTY_PAGE: LandingPage = {
  slug: "",
  published: false,
  heading: "",
  intro: "",
  productIds: [],
  showAllProducts: false,
  questions: [],
  whatsappText: "",
  seoTitle: "",
  seoDescription: "",
};

export function LandingEditor({ canEdit, canPublish, initial, products }: {
  canEdit: boolean;
  canPublish: boolean;
  initial: LandingPage[];
  products: Option[];
}) {
  const [pages, setPages] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function change(index: number, patch: Partial<LandingPage>) {
    setPages((current) => current.map((page, at) => (at === index ? { ...page, ...patch } : page)));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/content/landing-pages", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pages }),
      });
      const result = (await response.json()) as { error?: string; pages: LandingPage[] };
      if (!response.ok) throw new Error(result.error || "The landing pages could not be saved.");
      setPages(result.pages);
      setSaved(result.pages);
      setMessage("Saved.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The landing pages could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  const dirty = JSON.stringify(pages) !== JSON.stringify(saved);

  return (
    <form className="landing-editor" onSubmit={save} ref={form}>
      {pages.map((page, index) => {
        const id = `landing-${index}`;
        const unfinished = hasConfirmNotes(page);
        const savedPage = saved.find(({ slug }) => slug === page.slug);
        return (
          <Card
            description={
              page.published
                ? "Published. Anyone can see it, and it is in the sitemap for Google."
                : "Draft. Only you can see it, and Google is not told about it."
            }
            id={id}
            key={index}
            title={page.heading || "New page"}
          >
            <div className="settings-form">
              <div className="settings-field">
                <label htmlFor={`${id}-slug`}>Web address</label>
                <input
                  disabled={!canEdit}
                  id={`${id}-slug`}
                  maxLength={60}
                  onChange={(event) => change(index, { slug: event.target.value.toLowerCase().replace(/\s+/g, "-") })}
                  placeholder="return-gifts"
                  value={page.slug}
                />
                <p className="settings-note">beaulakrafts.com{LANDING_PATH}/{page.slug || "…"}</p>
              </div>
              <div className="settings-field">
                <label htmlFor={`${id}-heading`}>Heading</label>
                <input
                  disabled={!canEdit}
                  id={`${id}-heading`}
                  maxLength={80}
                  onChange={(event) => change(index, { heading: event.target.value })}
                  value={page.heading}
                />
              </div>
              <div className="settings-field settings-field-wide">
                <label htmlFor={`${id}-intro`}>Intro (keep it to two or three short lines)</label>
                <textarea
                  disabled={!canEdit}
                  id={`${id}-intro`}
                  maxLength={600}
                  onChange={(event) => change(index, { intro: event.target.value })}
                  rows={3}
                  value={page.intro}
                />
              </div>

              <fieldset className="content-picker settings-field-wide">
                <legend>Products</legend>
                <label className="landing-show-all">
                  <input
                    checked={page.showAllProducts}
                    disabled={!canEdit}
                    onChange={(event) => change(index, { showAllProducts: event.target.checked })}
                    type="checkbox"
                  />
                  <span>Show all products from the shop (new products appear by themselves)</span>
                </label>
                {!page.showAllProducts && (<>
                <p className="settings-note">
                  Choose up to {MAX_LANDING_PRODUCTS}. With none chosen, the page shows no products.
                  {" "}<strong>{page.productIds.length}</strong> selected.
                </p>
                <div className="content-picker-options">
                  {products.map((option) => {
                    const chosen = page.productIds.includes(option.id);
                    return (
                      <label key={option.id}>
                        <input
                          checked={chosen}
                          disabled={!canEdit || (!chosen && page.productIds.length >= MAX_LANDING_PRODUCTS)}
                          onChange={() => change(index, {
                            productIds: chosen
                              ? page.productIds.filter((item) => item !== option.id)
                              : [...page.productIds, option.id],
                          })}
                          type="checkbox"
                        />
                        <span>{option.name}</span>
                      </label>
                    );
                  })}
                </div>
                </>)}
              </fieldset>

              <fieldset className="settings-field-wide landing-questions">
                <legend>Questions</legend>
                {page.questions.map((item, number) => (
                  <div className="landing-question" key={number}>
                    <label>
                      <span>Question {number + 1}</span>
                      <input
                        disabled={!canEdit}
                        maxLength={120}
                        onChange={(event) => change(index, {
                          questions: page.questions.map((entry, at) => (at === number ? { ...entry, question: event.target.value } : entry)),
                        })}
                        value={item.question}
                      />
                    </label>
                    <label>
                      <span>Answer</span>
                      <textarea
                        disabled={!canEdit}
                        maxLength={500}
                        onChange={(event) => change(index, {
                          questions: page.questions.map((entry, at) => (at === number ? { ...entry, answer: event.target.value } : entry)),
                        })}
                        rows={2}
                        value={item.answer}
                      />
                    </label>
                    {canEdit && (
                      <button
                        className="ui-button ui-button-small"
                        onClick={() => change(index, { questions: page.questions.filter((_, at) => at !== number) })}
                        type="button"
                      >
                        Remove question
                      </button>
                    )}
                  </div>
                ))}
                {canEdit && page.questions.length < MAX_LANDING_QUESTIONS && (
                  <button
                    className="ui-button ui-button-small"
                    onClick={() => change(index, { questions: [...page.questions, { question: "", answer: "" }] })}
                    type="button"
                  >
                    Add a question
                  </button>
                )}
              </fieldset>

              <div className="settings-field settings-field-wide">
                <label htmlFor={`${id}-whatsapp`}>WhatsApp message (filled in when a customer taps the button)</label>
                <input
                  disabled={!canEdit}
                  id={`${id}-whatsapp`}
                  maxLength={300}
                  onChange={(event) => change(index, { whatsappText: event.target.value })}
                  value={page.whatsappText}
                />
              </div>
              <div className="settings-field">
                <label htmlFor={`${id}-seo-title`}>Search title (optional)</label>
                <input
                  disabled={!canEdit}
                  id={`${id}-seo-title`}
                  maxLength={70}
                  onChange={(event) => change(index, { seoTitle: event.target.value })}
                  value={page.seoTitle}
                />
              </div>
              <div className="settings-field">
                <label htmlFor={`${id}-seo-description`}>Search description (optional)</label>
                <textarea
                  disabled={!canEdit}
                  id={`${id}-seo-description`}
                  maxLength={160}
                  onChange={(event) => change(index, { seoDescription: event.target.value })}
                  rows={3}
                  value={page.seoDescription}
                />
              </div>

              <label className="settings-field-wide privacy-important">
                <input
                  checked={page.published}
                  disabled={!canEdit || !canPublish || (unfinished && !page.published)}
                  onChange={(event) => change(index, { published: event.target.checked })}
                  type="checkbox"
                />
                <span>
                  Published
                  {unfinished && " (fill in every [CONFIRM] note first)"}
                </span>
              </label>
              <div className="settings-field-wide landing-actions">
                {savedPage && (
                  <a className="ui-button ui-button-small" href={`${LANDING_PATH}/${savedPage.slug}`} rel="noopener noreferrer" target="_blank">
                    View page
                  </a>
                )}
                {canEdit && (
                  <button
                    className="ui-button ui-button-small"
                    onClick={() => setPages((current) => current.filter((_, at) => at !== index))}
                    type="button"
                  >
                    Remove this page
                  </button>
                )}
              </div>
            </div>
          </Card>
        );
      })}

      {canEdit && pages.length < MAX_LANDING_PAGES && (
        <button className="ui-button" onClick={() => setPages((current) => [...current, EMPTY_PAGE])} type="button">
          Add a landing page
        </button>
      )}
      {error && <p className="settings-feedback settings-feedback-error" role="alert">{error}</p>}
      {canEdit && (
        <SaveBar
          message={busy ? "Saving…" : "Unsaved changes"}
          onDiscard={() => {
            setPages(saved);
            setError("");
          }}
          onSave={() => form.current?.requestSubmit()}
          saveLabel="Save landing pages"
          saving={busy}
          visible={dirty || busy}
        />
      )}
      <Toast message={message} onClose={() => setMessage("")} />
    </form>
  );
}
