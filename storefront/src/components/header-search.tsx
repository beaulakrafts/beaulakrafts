"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { ProductArt } from "@/components/product-art";
import { formatPrice } from "@/lib/format-price";
import { normalizeSearchQuery, searchProducts } from "@/lib/product-search";
import { SearchIcon } from "./icons";

const MAX_SUGGESTIONS = 5;

type SearchItem = {
  id: string;
  name: string;
  slug: string;
  price: string;
  description: string;
  category: { name: string };
  fragrances: string[];
  image: string | null;
};

function Suggestions({
  items,
  query,
  onChoose,
}: {
  items: SearchItem[];
  query: string;
  onChoose: () => void;
}) {
  const matches = searchProducts(items, query);
  return (
    <div className="search-suggestions">
      <p className="sr-only" role="status">
        {matches.length === 1 ? "1 suggestion" : `${matches.length} suggestions`}
      </p>
      {matches.length > 0 ? (
        <ul>
          {matches.slice(0, MAX_SUGGESTIONS).map((item) => (
            <li key={item.id}>
              <Link href={`/product/${item.slug}`} onClick={onChoose}>
                <span className="search-suggestion-image">
                  {item.image ? (
                    <Image alt="" fill sizes="52px" src={item.image} unoptimized />
                  ) : (
                    <ProductArt caption={false} hint={`${item.category.name} ${item.name}`} sizes="52px" />
                  )}
                </span>
                <span className="search-suggestion-text">
                  <span>{item.name}</span>
                  <span>{item.category.name}</span>
                </span>
                <span>{formatPrice(item.price)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>No products match “{query}”.</p>
      )}
    </div>
  );
}

function SearchPanel({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = useState("");
  // Null until loaded. If loading fails, the search button still works.
  const [items, setItems] = useState<SearchItem[] | null>(null);
  const [searching, startSearch] = useTransition();
  const query = normalizeSearchQuery(text);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/public/search-products", { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((loaded: SearchItem[] | null) => setItems(loaded))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!query) return;
    // The panel stays open, showing progress, until the results are ready.
    startSearch(() => {
      router.push(`/shop?q=${encodeURIComponent(query)}`);
      onClose();
    });
  }

  return (
    <form
      action="/shop"
      className="header-search"
      id="header-search"
      onSubmit={handleSubmit}
      role="search"
    >
      <div className="header-search-row">
        <input
          aria-label="Search products"
          autoComplete="off"
          autoFocus
          enterKeyHint="search"
          maxLength={80}
          name="q"
          onChange={(event) => setText(event.currentTarget.value)}
          placeholder="Search products"
          type="search"
          value={text}
        />
        <button className="button button-dark" disabled={searching} type="submit">
          {searching ? "Searching…" : "Search"}
        </button>
      </div>
      {items && query ? (
        <Suggestions items={items} onChoose={onClose} query={query} />
      ) : null}
    </form>
  );
}

export function HeaderSearch() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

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
      {open ? <SearchPanel onClose={() => setOpen(false)} /> : null}
    </>
  );
}
