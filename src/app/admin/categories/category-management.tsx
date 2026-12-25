"use client";

import Image from "next/image";
import { useState, type FormEvent } from "react";
import type { CategoryRecord } from "@/lib/category-catalog";
import { ImagePicker } from "../images/image-picker";

type FormState = {
  name: string;
  slug: string;
  description: string;
  sortOrder: string;
  isActive: boolean;
  coverImageId: string;
  coverUrl: string;
};

const emptyForm: FormState = {
  name: "",
  slug: "",
  description: "",
  sortOrder: "0",
  isActive: true,
  coverImageId: "",
  coverUrl: "",
};

export function CategoryManagement({
  initialCategories,
}: {
  initialCategories: CategoryRecord[];
}) {
  const [categories, setCategories] = useState(initialCategories);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | "save" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);

  async function refresh() {
    const response = await fetch("/api/admin/categories", {
      cache: "no-store",
    });
    const result = (await response.json()) as
      | CategoryRecord[]
      | { error?: string };
    if (!response.ok) {
      throw new Error(
        "error" in result && result.error
          ? result.error
          : "Categories could not be loaded.",
      );
    }
    setCategories(result as CategoryRecord[]);
  }

  function startEdit(category: CategoryRecord) {
    setEditingId(category.id);
    setForm({
      name: category.name,
      slug: category.slug,
      description: category.description ?? "",
      sortOrder: String(category.sortOrder),
      isActive: category.isActive,
      coverImageId: category.coverImageId ?? "",
      coverUrl: category.coverUrl ?? "",
    });
    setMessage("");
    setError("");
  }

  function resetForm() {
    setEditingId(null);
    setForm(emptyForm);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyId) return;
    setMessage("");
    setError("");

    const sortOrder = Number(form.sortOrder);
    setBusyId("save");
    try {
      const response = await fetch(
        editingId ? `/api/admin/categories/${editingId}` : "/api/admin/categories",
        {
          method: editingId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: form.name,
            slug: form.slug,
            description: form.description,
            sortOrder: form.sortOrder.trim() === "" ? undefined : sortOrder,
            isActive: form.isActive,
            coverImageId: form.coverImageId || null,
          }),
        },
      );
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error || "The category could not be saved.");
      }
      await refresh();
      setMessage(
        editingId
          ? "Category updated successfully."
          : "Category added successfully.",
      );
      resetForm();
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "The category could not be saved.",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function setStatus(category: CategoryRecord, isActive: boolean) {
    if (busyId) return;
    if (
      !isActive &&
      !window.confirm(
        `Deactivate "${category.name}"? It will be hidden from the storefront.`,
      )
    ) {
      return;
    }
    setMessage("");
    setError("");
    setBusyId(category.id);
    try {
      const response = await fetch(`/api/admin/categories/${category.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(
          result.error || "The category status could not be changed.",
        );
      }
      await refresh();
      setMessage(
        isActive
          ? "Category activated successfully."
          : "Category deactivated successfully.",
      );
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "The category status could not be changed.",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function remove(category: CategoryRecord) {
    if (busyId) return;
    if (!window.confirm(`Delete "${category.name}"? This cannot be undone.`)) return;
    setMessage("");
    setError("");
    setBusyId(category.id);
    try {
      const response = await fetch(`/api/admin/categories/${category.id}`, {
        method: "DELETE",
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error || "The category could not be deleted.");
      }
      if (editingId === category.id) resetForm();
      setCategories((current) => current.filter(({ id }) => id !== category.id));
      setMessage(`"${category.name}" was deleted.`);
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "The category could not be deleted.",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="fragrance-management category-management">
      <header className="product-page-header">
        <div>
          <p className="admin-eyebrow">Catalogue</p>
          <h1>Categories</h1>
          <p>Manage the shop categories shown on the storefront. You can delete a category once it has no products.</p>
        </div>
      </header>

      {message && (
        <p className="fragrance-success" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="fragrance-error" role="alert">
          {error}
        </p>
      )}

      <section className="fragrance-add-panel" aria-labelledby="category-form-title">
        <div>
          <h2 id="category-form-title">
            {editingId ? "Edit category" : "Add category"}
          </h2>
          <p>
            {editingId
              ? "Changing the slug changes the category's storefront URL."
              : "Leave the slug blank to generate it from the name."}
          </p>
        </div>
        <form className="category-form" onSubmit={submit}>
          <div className="category-form-field">
            <label htmlFor="category-name">
              Name <span className="product-required">*</span>
            </label>
            <input
              id="category-name"
              maxLength={100}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              required
              value={form.name}
            />
          </div>
          <div className="category-form-field">
            <label htmlFor="category-slug">Slug</label>
            <input
              id="category-slug"
              maxLength={100}
              onChange={(event) => setForm({ ...form, slug: event.target.value })}
              placeholder="jar-candles"
              value={form.slug}
            />
          </div>
          <div className="category-form-field category-form-wide">
            <label htmlFor="category-description">Description</label>
            <textarea
              id="category-description"
              maxLength={1000}
              onChange={(event) =>
                setForm({ ...form, description: event.target.value })
              }
              rows={3}
              value={form.description}
            />
          </div>
          <div className="category-form-field">
            <label htmlFor="category-sort-order">Display order</label>
            <input
              id="category-sort-order"
              min={0}
              onChange={(event) =>
                setForm({ ...form, sortOrder: event.target.value })
              }
              step={1}
              type="number"
              value={form.sortOrder}
            />
          </div>
          <div className="category-form-field">
            <label htmlFor="category-active">Status</label>
            <select
              id="category-active"
              onChange={(event) =>
                setForm({ ...form, isActive: event.target.value === "active" })
              }
              value={form.isActive ? "active" : "inactive"}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          <div className="category-form-field category-form-wide season-photo category-cover-field">
            <span className="season-photo-label">Cover photo (home page card)</span>
            {form.coverUrl ? (
              <Image alt="" height={120} src={form.coverUrl} unoptimized width={120} />
            ) : (
              <p className="settings-note">
                No cover chosen, so the home page card shows one of this category&apos;s product photos.
              </p>
            )}
            <p className="settings-note">
              Best size: 1200 × 1200 pixels (square), as a JPG under 300 KB. The card shows it as a square.
            </p>
            <div className="season-photo-actions">
              <button className="settings-button-secondary" onClick={() => setPicking(true)} type="button">
                Choose from Images
              </button>
              {form.coverImageId && (
                <button
                  className="settings-button-secondary"
                  onClick={() => setForm({ ...form, coverImageId: "", coverUrl: "" })}
                  type="button"
                >
                  Remove cover
                </button>
              )}
            </div>
          </div>
          <div className="category-form-actions category-form-wide">
            <button
              className="product-button product-button-primary"
              disabled={busyId !== null}
              type="submit"
            >
              {busyId === "save"
                ? "Saving…"
                : editingId
                  ? "Save changes"
                  : "Add category"}
            </button>
            {editingId && (
              <button
                className="fragrance-inline-button fragrance-inline-button-muted"
                onClick={resetForm}
                type="button"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="fragrance-list-panel" aria-label="Category list">
        {categories.length === 0 ? (
          <div className="fragrance-empty">
            <h2>No categories yet</h2>
            <p>Add the first category above.</p>
          </div>
        ) : (
          <div className="fragrance-table-wrap">
            <table className="fragrance-table">
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Name</th>
                  <th scope="col">Slug</th>
                  <th scope="col">Description</th>
                  <th scope="col">Cover</th>
                  <th scope="col">Status</th>
                  <th scope="col">Products</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((category) => (
                  <tr key={category.id}>
                    <td>{category.sortOrder}</td>
                    <td>{category.name}</td>
                    <td>{category.slug}</td>
                    <td>{category.description ?? "—"}</td>
                    <td>
                      {category.coverUrl ? (
                        <Image
                          alt={`Cover photo for ${category.name}`}
                          className="category-cover-thumb"
                          height={44}
                          src={category.coverUrl}
                          unoptimized
                          width={44}
                        />
                      ) : (
                        "Automatic"
                      )}
                    </td>
                    <td>
                      <span
                        className={
                          category.isActive
                            ? "fragrance-status fragrance-status-active"
                            : "fragrance-status fragrance-status-inactive"
                        }
                      >
                        {category.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>{category.productCount}</td>
                    <td>
                      <div className="fragrance-actions">
                        <button
                          className="fragrance-action-button"
                          disabled={busyId !== null}
                          onClick={() => startEdit(category)}
                          type="button"
                        >
                          Edit
                        </button>
                        <button
                          className="fragrance-action-button"
                          disabled={busyId !== null}
                          onClick={() =>
                            void setStatus(category, !category.isActive)
                          }
                          type="button"
                        >
                          {category.isActive ? "Deactivate" : "Activate"}
                        </button>
                        {category.productCount === 0 && (
                          <button
                            aria-label={`Delete ${category.name}`}
                            className="fragrance-action-button"
                            disabled={busyId !== null}
                            onClick={() => void remove(category)}
                            type="button"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {picking && (
        <ImagePicker
          limit={1}
          onChoose={([image]) => {
            setForm((current) => ({ ...current, coverImageId: image.id, coverUrl: image.url }));
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
          usedIds={[]}
        />
      )}
    </div>
  );
}
