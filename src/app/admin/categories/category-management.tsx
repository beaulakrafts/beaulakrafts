"use client";

import Image from "next/image";
import { useState, type FormEvent } from "react";
import type { CategoryRecord } from "@/lib/category-catalog";
import { MAX_CARE_TIPS_LENGTH } from "@/lib/category-validation";
import { Card } from "../_components/ui/card";
import { ConfirmModal } from "../_components/ui/confirm-modal";
import { DataTable } from "../_components/ui/data-table";
import { EmptyState } from "../_components/ui/empty-state";
import { PageHeader } from "../_components/ui/page-header";
import { StatusBadge } from "../_components/ui/status-badge";
import { Toast } from "../_components/ui/toast";
import { ImagePicker } from "../images/image-picker";

type FormState = {
  name: string;
  slug: string;
  description: string;
  sortOrder: string;
  isActive: boolean;
  coverImageId: string;
  coverUrl: string;
  careTips: string;
};

const emptyForm: FormState = {
  name: "",
  slug: "",
  description: "",
  sortOrder: "0",
  isActive: true,
  coverImageId: "",
  coverUrl: "",
  careTips: "",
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
  const [confirming, setConfirming] = useState<
    { kind: "deactivate" | "delete"; category: CategoryRecord } | null
  >(null);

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
      careTips: category.careTips ?? "",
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
            careTips: form.careTips,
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
      <PageHeader
        description="Manage the shop categories shown on the storefront. You can delete a category once it has no products."
        title="Categories"
      />

      {error && (
        <p className="settings-banner settings-banner-error" role="alert">
          {error}
        </p>
      )}
      <Toast message={message} onClose={() => setMessage("")} />

      <Card
        description={
          editingId
            ? "Changing the slug changes the category's storefront URL."
            : "Leave the slug blank to generate it from the name."
        }
        id="category-form"
        title={editingId ? "Edit category" : "Add category"}
      >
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
          <div className="category-form-field category-form-wide">
            <label htmlFor="category-care-tips">Care tips (optional, one per line)</label>
            <textarea
              aria-describedby="category-care-tips-note"
              id="category-care-tips"
              maxLength={MAX_CARE_TIPS_LENGTH}
              onChange={(event) =>
                setForm({ ...form, careTips: event.target.value })
              }
              rows={5}
              value={form.careTips}
            />
            <p className="settings-note" id="category-care-tips-note">
              Shown as a list on the product page of every product in this category. Leave empty to show none.
            </p>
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
              <button className="ui-button" onClick={() => setPicking(true)} type="button">
                Choose from Images
              </button>
              {form.coverImageId && (
                <button
                  className="ui-button"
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
              className="ui-button ui-button-primary"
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
              <button className="ui-button" onClick={resetForm} type="button">
                Cancel
              </button>
            )}
          </div>
        </form>
      </Card>

      <Card id="category-list" title="All categories">
        <DataTable
          columns={[
            { key: "order", header: "Order", cell: (category) => category.sortOrder },
            { key: "name", header: "Name", cell: (category) => <strong>{category.name}</strong> },
            { key: "slug", header: "Slug", cell: (category) => category.slug },
            { key: "description", header: "Description", cell: (category) => category.description ?? "—" },
            {
              key: "cover",
              header: "Cover",
              cell: (category) =>
                category.coverUrl ? (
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
                ),
            },
            {
              key: "status",
              header: "Status",
              cell: (category) => (
                <StatusBadge tone={category.isActive ? "success" : "neutral"}>
                  {category.isActive ? "Active" : "Inactive"}
                </StatusBadge>
              ),
            },
            { key: "products", header: "Products", align: "end", cell: (category) => category.productCount },
            {
              key: "actions",
              header: "Actions",
              hideHeader: true,
              cell: (category) => (
                <div className="ui-row-actions">
                  <button
                    aria-label={`Edit ${category.name}`}
                    className="ui-button ui-button-small"
                    disabled={busyId !== null}
                    onClick={() => startEdit(category)}
                    type="button"
                  >
                    Edit
                  </button>
                  <button
                    aria-label={`${category.isActive ? "Deactivate" : "Activate"} ${category.name}`}
                    className="ui-button ui-button-small"
                    disabled={busyId !== null}
                    onClick={() =>
                      category.isActive
                        ? setConfirming({ kind: "deactivate", category })
                        : void setStatus(category, true)
                    }
                    type="button"
                  >
                    {category.isActive ? "Deactivate" : "Activate"}
                  </button>
                  {category.productCount === 0 && (
                    <button
                      aria-label={`Delete ${category.name}`}
                      className="ui-button ui-button-small ui-button-critical"
                      disabled={busyId !== null}
                      onClick={() => setConfirming({ kind: "delete", category })}
                      type="button"
                    >
                      Delete
                    </button>
                  )}
                </div>
              ),
            },
          ]}
          empty={<EmptyState title="No categories yet">Add the first category above.</EmptyState>}
          label="Categories"
          rowKey={(category) => category.id}
          rows={categories}
        />
      </Card>

      <ConfirmModal
        cancelLabel={confirming?.kind === "delete" ? "Keep category" : "Keep active"}
        confirmLabel={confirming?.kind === "delete" ? "Delete category" : "Deactivate"}
        danger={confirming?.kind === "delete"}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          const action = confirming;
          setConfirming(null);
          if (action?.kind === "delete") void remove(action.category);
          else if (action) void setStatus(action.category, false);
        }}
        open={confirming !== null}
        title={`${confirming?.kind === "delete" ? "Delete" : "Deactivate"} "${confirming?.category.name ?? ""}"?`}
      >
        {confirming?.kind === "delete"
          ? "This cannot be undone."
          : "It will be hidden from the storefront."}
      </ConfirmModal>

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
