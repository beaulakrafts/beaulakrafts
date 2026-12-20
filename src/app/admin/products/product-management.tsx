"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ProductDetails } from "./product-details";
import { ProductForm } from "./product-form";
import { ProductList } from "./product-list";
import { ProductOrder } from "./product-order";
import {
  PRODUCT_STATUSES,
  createEmptyProductForm,
  type ProductFormValues,
  type ProductImageFile,
  type ProductRecord,
  type ProductStatus,
} from "./product-types";
import { ProductSearchSelect } from "./product-search-select";
import { ProductStockPanel, addStock } from "./product-stock-panel";
import { shrinkProductImage } from "./shrink-product-image";

type ActivePanel =
  | { type: "list" }
  | { type: "order" }
  | { type: "form"; productId: string | null }
  | { type: "view"; productId: string };

function getDistinctOptions(values: string[]) {
  const options = new Map<string, string>();
  for (const value of values) {
    const trimmed = value.trim();
    const key = trimmed.toLowerCase();
    if (key && !options.has(key)) options.set(key, trimmed);
  }
  return [...options.values()].sort((left, right) =>
    left.localeCompare(right),
  );
}

export function ProductManagement({
  initialProducts,
  categories,
  fragranceOptions,
}: {
  initialProducts: ProductRecord[];
  categories: string[];
  fragranceOptions: string[];
}) {
  const router = useRouter();
  const products = initialProducts;
  const [activePanel, setActivePanel] = useState<ActivePanel>({ type: "list" });
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProductStatus | "">("");
  const [view, setView] = useState<"table" | "grid">("table");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [stockProductId, setStockProductId] = useState<string | null>(null);
  const previewUrls = useRef(new Set<string>());

  useEffect(
    () => () => {
      previewUrls.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrls.current.clear();
    },
    [],
  );

  function createProductImage(file: File): ProductImageFile {
    const previewUrl = URL.createObjectURL(file);
    previewUrls.current.add(previewUrl);
    return {
      id: crypto.randomUUID(),
      name: file.name,
      previewUrl,
      file,
    };
  }

  function releaseUnusedImages(nextProducts: ProductRecord[]) {
    const usedUrls = new Set(
      nextProducts.flatMap((product) =>
        product.images.map((image) => image.previewUrl),
      ),
    );
    previewUrls.current.forEach((url) => {
      if (!usedUrls.has(url)) {
        URL.revokeObjectURL(url);
        previewUrls.current.delete(url);
      }
    });
  }

  const editingProduct =
    activePanel.type === "form" && activePanel.productId
      ? products.find((product) => product.id === activePanel.productId)
      : undefined;
  const viewedProduct =
    activePanel.type === "view"
      ? products.find((product) => product.id === activePanel.productId)
      : undefined;

  function openForm(productId: string | null = null) {
    setActivePanel({ type: "form", productId });
  }

  function cancelForm() {
    releaseUnusedImages(products);
    setActivePanel({ type: "list" });
  }

  async function saveProduct(
    values: ProductFormValues,
    originalBulkPricingTierIds: string[],
    quantityToAdd: number,
  ) {
    if (activePanel.type !== "form") return;
    setNotice(null);

    const editableValues = { ...values };
    delete (editableValues as Partial<ProductFormValues>).stockQuantity;
    const body = new FormData();
    body.set(
      "product",
      JSON.stringify({
        ...editableValues,
        originalBulkPricingTierIds,
        images: editableValues.images.map(({ id, name, mediaAssetId }) => ({ id, name, mediaAssetId })),
      }),
    );
    for (const image of editableValues.images) {
      if (image.file) {
        body.set(`image:${image.id}`, await shrinkProductImage(image.file), image.name);
      }
    }

    const response = await fetch(
      activePanel.productId
        ? `/api/admin/products/${activePanel.productId}`
        : "/api/admin/products",
      {
        method: activePanel.productId ? "PUT" : "POST",
        body,
      },
    );
    const result = (await response.json()) as { id?: string; error?: string };
    if (!response.ok) {
      throw new Error(result.error ?? "The product could not be saved.");
    }

    // The product is already saved, so a stock problem is reported on the list
    // instead of keeping the form open and risking a second copy of the product.
    const productId = activePanel.productId ?? result.id;
    if (quantityToAdd > 0) {
      try {
        if (!productId) throw new Error("Use the Stock button next to the product.");
        await addStock(productId, quantityToAdd, crypto.randomUUID());
        setNotice({ text: `"${values.name.trim()}" was saved and ${quantityToAdd} added to stock.`, failed: false });
      } catch (error) {
        setNotice({
          text: `"${values.name.trim()}" was saved, but its stock may not have been added. Check its available quantity below before trying again. ${error instanceof Error ? error.message : ""}`.trim(),
          failed: true,
        });
      }
    }

    releaseUnusedImages(products);
    setActivePanel({ type: "list" });
    router.refresh();
  }

  async function removeProduct(product: ProductRecord) {
    if (
      !window.confirm(
        `Remove "${product.name}"? It will disappear from your shop and from this list. Orders already placed for it are kept.`,
      )
    ) return;

    setBusyId(product.id);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/products/${product.id}`, { method: "DELETE" });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(result.error);
      setNotice({ text: `"${product.name}" was removed.`, failed: false });
      router.refresh();
    } catch (error) {
      setNotice({
        text: (error instanceof Error && error.message) || "The product could not be removed. Please try again.",
        failed: true,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function setArchived(product: ProductRecord) {
    const archived = product.status !== "Archived";
    setBusyId(product.id);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/products/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string; inShop?: boolean };
      if (!response.ok) throw new Error(result.error);
      setNotice({
        text: archived
          ? `"${product.name}" was archived and is no longer in your shop. To bring it back, open Archived products.`
          : result.inShop
            ? Number(product.stockQuantity) > 0
              ? `"${product.name}" is back in your shop.`
              : `"${product.name}" was restored. Add stock to show it in your shop.`
            : `"${product.name}" was restored. It is still hidden: edit it to show it in your shop.`,
        failed: false,
      });
      router.refresh();
    } catch (error) {
      setNotice({
        text: (error instanceof Error && error.message) || "The product could not be changed. Please try again.",
        failed: true,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function setStatusOfSelected(active: boolean, chosen: ProductRecord[]) {
    const count = chosen.length === 1 ? `"${chosen[0].name}"` : `${chosen.length} products`;
    if (
      !window.confirm(
        active
          ? `Make ${count} active? Anything with stock will show in your shop straight away.`
          : `Archive ${count}? They will leave your shop. You can make them active again at any time.`,
      )
    ) return;

    setBusyId("selected");
    setNotice(null);
    try {
      const response = await fetch("/api/admin/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: chosen.map(({ id }) => id), active }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string; changed?: number };
      if (!response.ok) throw new Error(result.error);
      const changed = result.changed === 1 ? "1 product is" : `${result.changed} products are`;
      const noStock = chosen.filter(({ stockQuantity }) => Number(stockQuantity) <= 0).length;
      setNotice({
        text: !active
          ? `${changed} now archived and no longer in your shop.`
          : noStock
            ? `${changed} now active. ${noStock} ${noStock === 1 ? "has" : "have"} no stock and will show in your shop once you add some.`
            : `${changed} now active.`,
        failed: false,
      });
      setSelectedIds(new Set());
      router.refresh();
    } catch (error) {
      setNotice({
        text: (error instanceof Error && error.message) || "The products could not be changed. Please try again.",
        failed: true,
      });
    } finally {
      setBusyId(null);
    }
  }

  const archivedCount = products.filter(({ status }) => status === "Archived").length;
  // Nothing left to show once the last archived product is restored.
  const showArchived = statusFilter === "Archived" && archivedCount > 0;
  const activeFilter = statusFilter === "Archived" ? "" : statusFilter;
  const stockProduct = products.find((product) => product.id === stockProductId);
  const normalizedSearch = search.trim().toLowerCase();
  const filterCategories = getDistinctOptions([
    ...categories,
    ...products.flatMap((product) => [product.category, ...product.extraCategories]),
  ]);
  const filteredProducts = products.filter((product) => {
    const matchesSearch =
      !normalizedSearch ||
      product.name.toLowerCase().includes(normalizedSearch) ||
      product.sku.toLowerCase().includes(normalizedSearch);
    const matchesCategory =
      !categoryFilter || [product.category, ...product.extraCategories].includes(categoryFilter);
    const matchesStatus = showArchived
      ? product.status === "Archived"
      : product.status !== "Archived" && (!activeFilter || product.status === activeFilter);
    return matchesSearch && matchesCategory && matchesStatus;
  });
  // Only ticked products on show are changed, never ones hidden by a filter.
  const selected = filteredProducts.filter(({ id }) => selectedIds.has(id));
  const toActivate = selected.filter(({ status }) => status === "Draft" || status === "Archived");
  const toArchive = selected.filter(({ status }) => status !== "Archived");
  const emptyState =
    products.length === 0 ? (
      <div className="product-empty-state">
        <span aria-hidden="true" className="product-empty-icon">
          +
        </span>
        <h2>No products yet</h2>
        <p>
          Add confirmed product information to start building the catalogue.
          No sample products are preloaded.
        </p>
        <button
          className="product-button product-button-primary"
          onClick={() => openForm()}
          type="button"
        >
          Add your first product
        </button>
      </div>
    ) : (
      <div className="product-empty-state product-empty-state-compact">
        <h2>No matching products</h2>
        <p>Try a different search term or clear the selected filters.</p>
        <button
          className="product-button product-button-secondary"
          onClick={() => {
            setSearch("");
            setCategoryFilter("");
            setStatusFilter("");
          }}
          type="button"
        >
          Clear filters
        </button>
      </div>
    );

  if (activePanel.type === "form") {
    if (activePanel.productId && !editingProduct) {
      return (
        <div className="product-panel-message" role="alert">
          <h1>Product not found</h1>
          <button
            className="product-button product-button-secondary"
            onClick={() => setActivePanel({ type: "list" })}
            type="button"
          >
            Back to products
          </button>
        </div>
      );
    }

    const initialValues = editingProduct
      ? {
          ...editingProduct,
          status:
            editingProduct.status === "Out of Stock"
              ? "Active" as const
              : editingProduct.status,
          images: [...editingProduct.images],
          fragranceNames: [...editingProduct.fragranceNames],
          bulkPricingTiers: editingProduct.bulkPricingTiers.map((tier) => ({
            ...tier,
          })),
          customisation: { ...editingProduct.customisation },
        }
      : createEmptyProductForm();
    const availableCategories = getDistinctOptions([
      ...categories,
      ...(editingProduct ? [editingProduct.category, ...editingProduct.extraCategories] : []),
    ]);
    const availableFragrances = getDistinctOptions(fragranceOptions);

    return (
      <ProductForm
        categoryOptions={availableCategories}
        fragranceOptions={availableFragrances}
        initialValues={initialValues}
        key={activePanel.productId ?? "new-product"}
        onCancel={cancelForm}
        onCreateImage={createProductImage}
        onSave={saveProduct}
      />
    );
  }

  if (activePanel.type === "order") {
    return (
      <ProductOrder
        categories={filterCategories}
        onCancel={() => setActivePanel({ type: "list" })}
        onSaved={() => {
          setNotice({ text: "The new order is saved and showing in your shop.", failed: false });
          setActivePanel({ type: "list" });
          router.refresh();
        }}
        products={products}
      />
    );
  }

  if (activePanel.type === "view") {
    if (!viewedProduct) {
      return (
        <div className="product-panel-message" role="alert">
          <h1>Product not found</h1>
          <button
            className="product-button product-button-secondary"
            onClick={() => setActivePanel({ type: "list" })}
            type="button"
          >
            Back to products
          </button>
        </div>
      );
    }

    return (
      <ProductDetails
        onBack={() => setActivePanel({ type: "list" })}
        onEdit={() => openForm(viewedProduct.id)}
        product={viewedProduct}
      />
    );
  }

  return (
    <div className="product-management">
      <header className="product-page-header">
        <div>
          <p className="admin-eyebrow">Catalogue</p>
          <h1>Products</h1>
          <p>Manage product details, pricing and stock. Products with no stock are hidden from your shop.</p>
        </div>
        <div className="product-order-actions">
          {products.length > 1 && (
            <button
              className="product-button product-button-secondary"
              onClick={() => {
                setNotice(null);
                setActivePanel({ type: "order" });
              }}
              type="button"
            >
              Change order
            </button>
          )}
          <button
            className="product-button product-button-primary"
            onClick={() => openForm()}
            type="button"
          >
            <span aria-hidden="true">+</span> Add Product
          </button>
        </div>
      </header>

      {notice && (
        <p
          className={`settings-banner${notice.failed ? " settings-banner-error" : ""}`}
          role={notice.failed ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}

      {stockProduct && (
        <ProductStockPanel
          key={stockProduct.id}
          onClose={() => setStockProductId(null)}
          onSaved={(text) => {
            setNotice({ text, failed: false });
            setStockProductId(null);
            router.refresh();
          }}
          product={stockProduct}
        />
      )}

      <section aria-label="Product list controls" className="product-list-panel">
        <div className="product-list-toolbar">
          <div className="product-search-field">
            <label htmlFor="product-search">Search products</label>
            <input
              id="product-search"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name or SKU"
              type="search"
              value={search}
            />
          </div>
          <ProductSearchSelect
            clearable={false}
            emptyOptionLabel="All categories"
            filter
            id="product-category-filter"
            label="Category"
            onChange={setCategoryFilter}
            options={filterCategories}
            placeholder="Search categories"
            value={categoryFilter}
          />
          <div className="product-filter-field">
            <label htmlFor="product-status-filter">Status</label>
            <select
              id="product-status-filter"
              onChange={(event) =>
                setStatusFilter(
                  PRODUCT_STATUSES.find(
                    (status) => status === event.target.value,
                  ) ?? "",
                )
              }
              value={showArchived ? "Archived" : activeFilter}
            >
              <option value="">All statuses</option>
              {PRODUCT_STATUSES.filter((status) => status !== "Archived" || archivedCount > 0).map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </div>
          <div aria-label="Product view" className="product-view-toggle">
            <button
              aria-pressed={view === "table"}
              onClick={() => setView("table")}
              type="button"
            >
              Table
            </button>
            <button
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
              type="button"
            >
              Grid
            </button>
          </div>
        </div>

        {(filteredProducts.length > 0 || archivedCount > 0) && (
          <div className="product-results-summary">
            {filteredProducts.length} {showArchived ? "archived " : ""}
            {filteredProducts.length === 1 ? "product" : "products"}
            {archivedCount > 0 && (
              <button
                className="product-archived-link"
                onClick={() => setStatusFilter(showArchived ? "" : "Archived")}
                type="button"
              >
                {showArchived ? "Back to all products" : `Archived products (${archivedCount})`}
              </button>
            )}
          </div>
        )}
        {filteredProducts.length > 0 && (
          <div className="product-bulk-bar">
            <label className="product-check">
              <input
                checked={selected.length === filteredProducts.length}
                onChange={(event) =>
                  setSelectedIds(new Set(event.target.checked ? filteredProducts.map(({ id }) => id) : []))
                }
                ref={(input) => {
                  if (input) input.indeterminate = selected.length > 0 && selected.length < filteredProducts.length;
                }}
                type="checkbox"
              />
              {selected.length > 0 ? `${selected.length} selected` : "Select all"}
            </label>
            {selected.length > 0 && (
              <>
                <button
                  className="product-button product-button-secondary"
                  disabled={busyId !== null || toActivate.length === 0}
                  onClick={() => setStatusOfSelected(true, toActivate)}
                  type="button"
                >
                  Make active
                </button>
                <button
                  className="product-button product-button-secondary"
                  disabled={busyId !== null || toArchive.length === 0}
                  onClick={() => setStatusOfSelected(false, toArchive)}
                  type="button"
                >
                  Archive
                </button>
              </>
            )}
          </div>
        )}
        <ProductList
          emptyState={emptyState}
          onArchive={setArchived}
          onStock={(product) => {
            setNotice(null);
            setStockProductId(product.id);
          }}
          onEdit={(productId) => openForm(productId)}
          onRemove={removeProduct}
          onView={(productId) => setActivePanel({ type: "view", productId })}
          products={filteredProducts}
          busyId={busyId}
          onSelect={(productId, checked) => {
            const next = new Set(selectedIds);
            if (checked) next.add(productId);
            else next.delete(productId);
            setSelectedIds(next);
          }}
          selectedIds={selectedIds}
          view={view}
        />
      </section>
    </div>
  );
}
