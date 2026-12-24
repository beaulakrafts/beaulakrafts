"use client";

import { useSearchParams } from "next/navigation";
import { ProductCard } from "@/components/product-card";
import {
  applyFilters,
  filterOptions,
  readFilters,
  SORT_OPTIONS,
} from "@/lib/product-filters";
import type { PublicProduct } from "@/lib/public-catalog";

// The choices live in the web address, so Back and shared links keep them.
function setParams(changes: Record<string, string>) {
  const params = new URLSearchParams(window.location.search);
  for (const [name, value] of Object.entries(changes)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}

// Product grid with sorting and filters, for the shop and category pages.
export function ProductBrowser({ products }: { products: PublicProduct[] }) {
  const options = filterOptions(products);
  const filters = readFilters(useSearchParams(), options);
  const shown = applyFilters(products, filters);
  const filtered = Boolean(filters.price || filters.fragrance || filters.inStockOnly);
  const clear = () => setParams({ price: "", fragrance: "", stock: "" });

  return (
    <>
      <div className="catalogue-tools">
        <p aria-live="polite" className="catalogue-count">
          {shown.length === 1 ? "1 product" : `${shown.length} products`}
        </p>
        {options.prices.length > 0 && (
          <label>
            <span>Price</span>
            <select
              onChange={(event) => setParams({ price: event.target.value })}
              value={filters.price}
            >
              <option value="">Any price</option>
              {options.prices.map(({ value, label }) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
        )}
        {options.fragrances.length > 0 && (
          <label>
            <span>Fragrance</span>
            <select
              onChange={(event) => setParams({ fragrance: event.target.value })}
              value={filters.fragrance}
            >
              <option value="">Any fragrance</option>
              {options.fragrances.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>
        )}
        {options.inStock && (
          <label className="catalogue-check">
            <input
              checked={filters.inStockOnly}
              onChange={(event) => setParams({ stock: event.target.checked ? "in" : "" })}
              type="checkbox"
            />
            <span>In stock only</span>
          </label>
        )}
        <label>
          <span>Sort by</span>
          <select
            onChange={(event) =>
              setParams({ sort: event.target.value === "featured" ? "" : event.target.value })
            }
            value={filters.sort}
          >
            {SORT_OPTIONS.map(({ value, label }) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        {filtered && (
          <button className="catalogue-clear" onClick={clear} type="button">
            Clear filters
          </button>
        )}
      </div>

      {shown.length > 0 ? (
        <div className="catalogue-grid">
          {shown.map((product, index) => (
            <ProductCard eager={index < 4} key={product.id} product={product} />
          ))}
        </div>
      ) : (
        <div className="catalogue-empty">
          <h2>No products match these filters</h2>
          <p>Choose a different price or fragrance, or clear the filters.</p>
        </div>
      )}
    </>
  );
}
