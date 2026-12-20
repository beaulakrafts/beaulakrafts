"use client";

import { useState } from "react";
import { moveProduct } from "@/lib/product-order";
import { ProductStatus, ProductThumbnail } from "./product-list";
import type { ProductRecord } from "./product-types";

export function ProductOrder({
  categories,
  products,
  onCancel,
  onSaved,
}: {
  categories: string[];
  products: ProductRecord[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [ids, setIds] = useState(() => products.map(({ id }) => id));
  const [category, setCategory] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [moved, setMoved] = useState("");

  const productsById = new Map(products.map((product) => [product.id, product]));
  const shown = ids
    .flatMap((id) => productsById.get(id) ?? [])
    .filter(
      (product) =>
        product.status !== "Archived" &&
        (!category || [product.category, ...product.extraCategories].includes(category)),
    );

  function move(product: ProductRecord, to: number) {
    const place = Math.min(Math.max(to, 0), shown.length - 1);
    setIds(moveProduct(ids, shown.map(({ id }) => id), product.id, place));
    setMoved(`${product.name} is now number ${place + 1} of ${shown.length}.`);
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/admin/products", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(result.error);
      onSaved();
    } catch (failure) {
      setError(
        (failure instanceof Error && failure.message) || "The order could not be saved. Please try again.",
      );
      setSaving(false);
    }
  }

  return (
    <div className="product-management">
      <header className="product-page-header">
        <div>
          <p className="admin-eyebrow">Catalogue</p>
          <h1>Change order</h1>
          <p>
            Customers see products in this order. Use the arrows, or type a new number and press Enter.
            New products go to the top until you move them.
          </p>
        </div>
        <div className="product-order-actions">
          <button className="product-button product-button-secondary" disabled={saving} onClick={onCancel} type="button">
            Cancel
          </button>
          <button className="product-button product-button-primary" disabled={saving} onClick={save} type="button">
            {saving ? "Saving…" : "Save order"}
          </button>
        </div>
      </header>

      {error && <p className="settings-banner settings-banner-error" role="alert">{error}</p>}
      <p aria-live="polite" className="sr-only">{moved}</p>

      <section aria-label="Product order" className="product-list-panel product-order">
        <div className="product-filter-field">
          <label htmlFor="product-order-category">Show</label>
          <select
            id="product-order-category"
            onChange={(event) => setCategory(event.target.value)}
            value={category}
          >
            <option value="">All products</option>
            {categories.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        {shown.length === 0 ? (
          <p>No products in this category.</p>
        ) : (
          <ol className="content-order">
            {shown.map((product, index) => (
              <li key={product.id}>
                <input
                  aria-label={`Position of ${product.name}`}
                  defaultValue={index + 1}
                  inputMode="numeric"
                  key={index}
                  onBlur={(event) => {
                    const place = Number(event.target.value);
                    if (Number.isInteger(place) && place >= 1 && place !== index + 1) move(product, place - 1);
                    else event.target.value = String(index + 1);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
                <ProductThumbnail product={product} />
                <span className="content-order-label">
                  {product.name}
                  {product.status !== "Active" && <ProductStatus status={product.status} />}
                </span>
                <span className="product-row-actions">
                  <button
                    aria-label={`Move ${product.name} up`}
                    disabled={index === 0}
                    onClick={() => move(product, index - 1)}
                    type="button"
                  >
                    ↑
                  </button>
                  <button
                    aria-label={`Move ${product.name} down`}
                    disabled={index === shown.length - 1}
                    onClick={() => move(product, index + 1)}
                    type="button"
                  >
                    ↓
                  </button>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
