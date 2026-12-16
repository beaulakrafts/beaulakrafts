"use client";

import { useState, type FocusEvent, type KeyboardEvent } from "react";

type ProductSearchSelectProps = {
  id: string;
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  placeholder: string;
  error?: string;
  hint?: string;
  required?: boolean;
  emptyOptionLabel?: string;
  filter?: boolean;
  clearable?: boolean;
};

function normalize(value: string) {
  return value.trim().toLowerCase();
}

export function ProductSearchSelect({
  id,
  label,
  value,
  options,
  onChange,
  placeholder,
  error,
  hint,
  required = false,
  emptyOptionLabel,
  filter = false,
  clearable = true,
}: ProductSearchSelectProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = `${id}-options`;
  const normalizedOptions = Array.from(
    new Map(
      options
        .map((option) => option.trim())
        .filter(Boolean)
        .map((option) => [normalize(option), option]),
    ).values(),
  );
  const choices = [
    ...(emptyOptionLabel ? [{ label: emptyOptionLabel, value: "" }] : []),
    ...normalizedOptions.map((option) => ({ label: option, value: option })),
  ];
  const normalizedQuery = normalize(searchQuery);
  const filteredChoices = choices.filter(
    (choice) =>
      normalize(choice.label).includes(normalizedQuery) ||
      normalize(choice.value).includes(normalizedQuery),
  );
  const activeChoice = filteredChoices[activeIndex];
  const listIsOpen = open && filteredChoices.length > 0;
  const describedBy = [
    error ? `${id}-error` : "",
    hint ? `${id}-hint` : "",
  ]
    .filter(Boolean)
    .join(" ") || undefined;
  const wrapperClass = filter
    ? "product-filter-field product-search-select"
    : "product-field product-search-select";

  function choose(valueToSelect: string) {
    onChange(valueToSelect);
    setOpen(false);
    setIsSearching(false);
    setSearchQuery("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setIsSearching(false);
        setSearchQuery("");
        const selectedIndex = choices.findIndex(
          (choice) => choice.value === value,
        );
        setActiveIndex(selectedIndex);
        return;
      }

      if (filteredChoices.length) {
        setActiveIndex((current) =>
          current < 0
            ? event.key === "ArrowDown"
              ? 0
              : filteredChoices.length - 1
            : event.key === "ArrowDown"
              ? (current + 1) % filteredChoices.length
              : (current - 1 + filteredChoices.length) %
                filteredChoices.length,
        );
      }
      return;
    }

    if (event.key === "Enter" && open) {
      event.preventDefault();
      if (activeChoice) choose(activeChoice.value);
      return;
    }

    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      setIsSearching(false);
      setSearchQuery("");
    }
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setOpen(false);
      setIsSearching(false);
      setSearchQuery("");
    }
  }

  return (
    <div className={wrapperClass} onBlur={handleBlur}>
      <label htmlFor={id}>
        <span id={`${id}-label`}>
          {label}
          {required && <span className="product-required"> *</span>}
        </span>
      </label>
      <div
        className={`product-search-select-control${clearable && value ? " has-clear" : ""}`}
      >
        <input
          aria-activedescendant={
            open && activeChoice ? `${listId}-${activeIndex}` : undefined
          }
          aria-autocomplete="list"
          aria-controls={listIsOpen ? listId : undefined}
          aria-describedby={describedBy}
          aria-expanded={listIsOpen}
          aria-invalid={Boolean(error)}
          aria-required={required}
          autoComplete="off"
          className="product-search-select-input"
          id={id}
          onChange={(event) => {
            setSearchQuery(event.target.value);
            setIsSearching(true);
            setOpen(true);
            setActiveIndex(0);
          }}
          onFocus={(event) => {
            setOpen(true);
            setIsSearching(false);
            setSearchQuery("");
            const selectedIndex = choices.findIndex(
              (choice) => choice.value === value,
            );
            setActiveIndex(selectedIndex);
            event.currentTarget.select();
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          role="combobox"
          value={open && isSearching ? searchQuery : value}
        />
        {clearable && value && (
          <button
            aria-label={`Clear ${label.toLowerCase()}`}
            className="product-search-select-clear"
            onClick={() => choose("")}
            type="button"
          >
            ×
          </button>
        )}
        <span aria-hidden="true" className="product-search-select-chevron">
          ▾
        </span>
        {listIsOpen && (
          <div
            aria-labelledby={`${id}-label`}
            className="product-search-select-menu"
            id={listId}
            role="listbox"
          >
            {filteredChoices.map((choice, index) => (
              <button
                aria-selected={choice.value === value}
                className="product-search-select-option"
                data-active={index === activeIndex}
                id={`${listId}-${index}`}
                key={`${choice.value || "empty"}-${choice.label}`}
                onClick={() => choose(choice.value)}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                role="option"
                tabIndex={-1}
                type="button"
              >
                {choice.label}
              </button>
            ))}
          </div>
        )}
        {open && filteredChoices.length === 0 && (
          <span className="product-search-select-empty" role="status">
            No matching options.
          </span>
        )}
      </div>
      {error && (
        <span className="product-field-error" id={`${id}-error`}>
          {error}
        </span>
      )}
      {!error && hint && (
        <span className="product-field-hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
    </div>
  );
}
