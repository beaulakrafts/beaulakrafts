"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { SearchIcon } from "./icons";

export function HeaderSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [searching, startSearch] = useTransition();
  const toggle = useRef<HTMLButtonElement>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    if (!query) return;
    // The panel stays open, showing progress, until the results are ready.
    startSearch(() => {
      router.push(`/shop?q=${encodeURIComponent(query)}`);
      setOpen(false);
    });
  }

  return (
    <>
      <button
        aria-controls="header-search"
        aria-expanded={open}
        aria-label="Search products"
        className="header-search-toggle"
        onClick={() => {
          // The search panel and the mobile menu open in the same place.
          document.querySelector(".mobile-menu[open]")?.removeAttribute("open");
          setOpen(!open);
        }}
        ref={toggle}
        type="button"
      >
        <SearchIcon className="header-icon" />
      </button>
      {open ? (
        <form
          action="/shop"
          className="header-search"
          id="header-search"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setOpen(false);
            toggle.current?.focus();
          }}
          onSubmit={handleSubmit}
          role="search"
        >
          <input
            aria-label="Search products"
            autoComplete="off"
            autoFocus
            enterKeyHint="search"
            maxLength={80}
            name="q"
            placeholder="Search products"
            type="search"
          />
          <button className="button button-dark" disabled={searching} type="submit">
            {searching ? "Searching…" : "Search"}
          </button>
        </form>
      ) : null}
    </>
  );
}
