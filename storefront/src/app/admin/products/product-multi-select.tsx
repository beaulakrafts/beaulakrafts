"use client";

import { useState, type KeyboardEvent } from "react";

type ProductMultiSelectProps = {
  id: string;
  label: string;
  values: string[];
  options: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
};

function normalize(value: string) {
  return value.trim().toLowerCase();
}

export function ProductMultiSelect({
  id,
  label,
  values,
  options,
  onChange,
  placeholder,
}: ProductMultiSelectProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const normalizedValues = new Set(values.map(normalize));
  const uniqueOptions = Array.from(
    new Map(
      options
        .map((option) => option.trim())
        .filter(Boolean)
        .map((option) => [normalize(option), option]),
    ).values(),
  );
  const normalizedQuery = normalize(query);
  const matchingSelectedValue = values.find(
    (value) => normalize(value) === normalizedQuery,
  );
  const suggestions = uniqueOptions.filter(
    (option) =>
      !normalizedValues.has(normalize(option)) &&
      normalize(option).includes(normalizedQuery),
  );
  const listIsOpen = open && suggestions.length > 0;
  const listId = `${id}-options`;
  const activeOption = suggestions[activeIndex];

  function selectValue(value: string) {
    const trimmedValue = value.trim();
    const normalizedValue = normalize(trimmedValue);
    if (!normalizedValue || normalizedValues.has(normalizedValue)) return;

    const canonicalValue = uniqueOptions.find(
      (option) => normalize(option) === normalizedValue,
    );
    if (!canonicalValue) return;

    onChange([...values, canonicalValue]);
    setQuery("");
    setOpen(true);
    setActiveIndex(0);
  }

  function removeValue(value: string) {
    const normalizedValue = normalize(value);
    onChange(values.filter((current) => normalize(current) !== normalizedValue));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (suggestions.length) {
        setActiveIndex((current) =>
          current < 0
            ? event.key === "ArrowDown"
              ? 0
              : suggestions.length - 1
            : event.key === "ArrowDown"
              ? (current + 1) % suggestions.length
              : (current - 1 + suggestions.length) % suggestions.length,
        );
      }
      return;
    }

    if (event.key === "Enter" && open) {
      event.preventDefault();
      if (activeOption) selectValue(activeOption);
      return;
    }

    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      setQuery("");
    }
  }

  return (
    <div className="product-field product-field-wide product-multi-select">
      <label htmlFor={id}>{label}</label>
      {values.length > 0 && (
        <ul aria-label={`Selected ${label.toLowerCase()}`} className="product-selected-values">
          {values.map((value) => (
            <li key={normalize(value)}>
              <span>{value}</span>
              <button
                aria-label={`Remove ${value}`}
                onClick={() => removeValue(value)}
                type="button"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="product-multi-select-control">
        <input
          aria-activedescendant={
            open && activeOption ? `${listId}-${activeIndex}` : undefined
          }
          aria-autocomplete="list"
          aria-controls={listIsOpen ? listId : undefined}
          aria-expanded={listIsOpen}
          autoComplete="off"
          id={id}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActiveIndex(0);
          }}
          onFocus={() => {
            setOpen(true);
            setActiveIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => setOpen(false)}
          placeholder={placeholder}
          role="combobox"
          value={query}
        />
        {listIsOpen && (
          <div
            className="product-multi-select-options"
            aria-label={`${label} suggestions`}
            id={listId}
            role="listbox"
          >
            {suggestions.map((option, index) => (
              <button
                aria-selected={false}
                className="product-multi-select-option"
                data-active={index === activeIndex}
                id={`${listId}-${index}`}
                key={normalize(option)}
                onClick={() => selectValue(option)}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                role="option"
                tabIndex={-1}
                type="button"
              >
                {option}
              </button>
            ))}
          </div>
        )}
      </div>
      {matchingSelectedValue && (
        <span className="product-field-hint">Already selected.</span>
      )}
      {open && normalizedQuery && !suggestions.length && !matchingSelectedValue && (
        <span className="product-field-hint" role="status">
          No matching fragrances. Choose a fragrance from the database list.
        </span>
      )}
      {!values.length && !uniqueOptions.length && !normalizedQuery && (
        <span className="product-field-hint">
          No active fragrance records exist in the catalogue. Add or activate
          fragrances in{" "}
          <a className="product-inline-link" href="/admin/fragrances">
            Fragrance Management
          </a>{" "}
          before assigning them to products.
        </span>
      )}
    </div>
  );
}
