"use client";

import { MAX_FAQ_ITEMS, type FaqItem } from "@/lib/content-validation";

// The homepage questions and answers, in the order shoppers see them.
export function FaqList({
  disabled,
  items,
  onChange,
}: {
  disabled: boolean;
  items: FaqItem[];
  onChange: (items: FaqItem[]) => void;
}) {
  const change = (index: number, values: Partial<FaqItem>) =>
    onChange(items.map((item, i) => (i === index ? { ...item, ...values } : item)));
  const move = (index: number, delta: -1 | 1) => {
    const next = [...items];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };
  return (
    <>
      {items.map((item, index) => (
        <fieldset className="content-repeat" key={`${index}-${items.length}`}>
          <legend>Question {index + 1}</legend>
          <div className="settings-form">
            <div className="settings-field settings-field-wide">
              <label htmlFor={`faq-question-${index}`}>Question</label>
              <input disabled={disabled} id={`faq-question-${index}`} maxLength={120} onChange={(e) => change(index, { question: e.target.value })} value={item.question} />
            </div>
            <div className="settings-field settings-field-wide">
              <label htmlFor={`faq-answer-${index}`}>Answer</label>
              <textarea disabled={disabled} id={`faq-answer-${index}`} maxLength={600} onChange={(e) => change(index, { answer: e.target.value })} rows={3} value={item.answer} />
            </div>
            <div className="settings-field settings-field-wide">
              <label htmlFor={`faq-href-${index}`}>“Find out more” link (optional, for example /policies/returns)</label>
              <input disabled={disabled} id={`faq-href-${index}`} maxLength={200} onChange={(e) => change(index, { href: e.target.value })} value={item.href} />
            </div>
          </div>
          {!disabled && (
            <p className="ui-badge-row">
              <button aria-label={`Move question ${index + 1} up`} className="ui-button ui-button-small" disabled={index === 0} onClick={() => move(index, -1)} type="button">↑</button>
              <button aria-label={`Move question ${index + 1} down`} className="ui-button ui-button-small" disabled={index === items.length - 1} onClick={() => move(index, 1)} type="button">↓</button>
              <button aria-label={`Remove question ${index + 1}`} className="ui-button ui-button-small" onClick={() => onChange(items.filter((_, i) => i !== index))} type="button">
                Remove
              </button>
            </p>
          )}
        </fieldset>
      ))}
      {!disabled && items.length < MAX_FAQ_ITEMS && (
        <button className="ui-button" onClick={() => onChange([...items, { question: "", answer: "", href: "" }])} type="button">
          Add a question
        </button>
      )}
    </>
  );
}
