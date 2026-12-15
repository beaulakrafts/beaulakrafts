"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ProductDetails } from "./product-details";
import { ProductForm } from "./product-form";
import { ProductList } from "./product-list";
import {
  PRODUCT_STATUSES,
  addStockError,
  createEmptyProductForm,
  type ProductFormValues,
  type ProductImageFile,
  type ProductRecord,
  type ProductStatus,
} from "./product-types";
import { ProductSearchSelect } from "./product-search-select";

type ActivePanel =
  | { type: "list" }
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

async function receiveStock(productId: string, quantity: number, requestKey: string) {
  const response = await fetch("/api/admin/inventory/receipts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      productId,
      quantityDelta: quantity,
      reason: "Stock added from Products",
      idempotencyKey: requestKey,
    }),
  });
  const result = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(result.error || "The stock could not be added. Please try again.");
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
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const [stockFor, setStockFor] = useState<{ id: string; requestKey: string } | null>(null);
  const [stockInput, setStockInput] = useState("");
  const [stockError, setStockError] = useState("");
  const [savingStock, setSavingStock] = useState(false);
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
    addStock: number,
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
        images: editableValues.images.map(({ id, name }) => ({ id, name })),
      }),
    );
    editableValues.images.forEach((image) => {
      if (image.file) body.set(`image:${image.id}`, image.file, image.name);
    });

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
    if (addStock > 0) {
      try {
        if (!productId) throw new Error("Use Add stock next to the product.");
        await receiveStock(productId, addStock, crypto.randomUUID());
        setNotice({ text: `"${values.name.trim()}" was saved and ${addStock} added to stock.`, failed: false });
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

    setRemovingId(product.id);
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
      setRemovingId(null);
    }
  }

  function openStock(product: ProductRecord) {
    setStockFor({ id: product.id, requestKey: crypto.randomUUID() });
    setStockInput("");
    setStockError("");
    setNotice(null);
  }

  async function submitStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stockFor || savingStock) return;
    const problem = addStockError(stockInput);
    setStockError(problem);
    if (problem) return;
    const name = products.find((product) => product.id === stockFor.id)?.name ?? "The product";
    setSavingStock(true);
    try {
      await receiveStock(stockFor.id, Number(stockInput), stockFor.requestKey);
      setNotice({ text: `${Number(stockInput)} added to stock for "${name}".`, failed: false });
      setStockFor(null);
      router.refresh();
    } catch (error) {
      setStockError((error instanceof Error && error.message) || "The stock could not be added. Please try again.");
    } finally {
      setSavingStock(false);
    }
  }

  const stockProduct = stockFor ? products.find((product) => product.id === stockFor.id) : undefined;
  const normalizedSearch = search.trim().toLowerCase();
  const filterCategories = getDistinctOptions([
    ...categories,
    ...products.map((product) => product.category),
  ]);
  const filteredProducts = products.filter((product) => {
    const matchesSearch =
      !normalizedSearch ||
      product.name.toLowerCase().includes(normalizedSearch) ||
      product.sku.toLowerCase().includes(normalizedSearch);
    const matchesCategory =
      !categoryFilter || product.category === categoryFilter;
    const matchesStatus = !statusFilter || product.status === statusFilter;
    return matchesSearch && matchesCategory && matchesStatus;
  });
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
    const existingSkus = products
      .filter((product) => product.id !== activePanel.productId)
      .map((product) => product.sku);
    const availableCategories = getDistinctOptions([
      ...categories,
      ...(editingProduct ? [editingProduct.category] : []),
    ]);
    const availableFragrances = getDistinctOptions(fragranceOptions);

    return (
      <ProductForm
        categoryOptions={availableCategories}
        existingSkus={existingSkus}
        fragranceOptions={availableFragrances}
        initialValues={initialValues}
        key={activePanel.productId ?? "new-product"}
        onCancel={cancelForm}
        onCreateImage={createProductImage}
        onSave={saveProduct}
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
        <button
          className="product-button product-button-primary"
          onClick={() => openForm()}
          type="button"
        >
          <span aria-hidden="true">+</span> Add Product
        </button>
      </header>

      <div className="product-session-note">
        Product information is loaded from the catalogue database.
      </div>
      {notice && (
        <p
          className={`settings-banner${notice.failed ? " settings-banner-error" : ""}`}
          role={notice.failed ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}

      {stockProduct && (
        <form aria-label={`Add stock for ${stockProduct.name}`} className="product-stock-panel" key={stockProduct.id} noValidate onSubmit={submitStock}>
          <div className="product-stock-about">
            <h2>Add stock: {stockProduct.name}</h2>
            <p>
              {stockProduct.stockQuantity} available now. Minimum order is {stockProduct.minimumOrderQuantity}.
              To reduce stock, use Adjust in <Link href="/admin/inventory">Inventory</Link>.
            </p>
          </div>
          <div className="product-search-field">
            <label htmlFor="product-stock-quantity">Quantity to add</label>
            <input
              aria-describedby={stockError ? "product-stock-error" : undefined}
              aria-invalid={stockError ? true : undefined}
              autoFocus
              id="product-stock-quantity"
              inputMode="numeric"
              min={1}
              onChange={(event) => setStockInput(event.target.value)}
              step={1}
              type="number"
              value={stockInput}
            />
            {stockError && <span className="product-field-error" id="product-stock-error" role="alert">{stockError}</span>}
          </div>
          <div className="product-stock-actions">
            <button className="product-button product-button-primary" disabled={savingStock} type="submit">
              {savingStock ? "Saving…" : "Add stock"}
            </button>
            <button className="product-button product-button-secondary" disabled={savingStock} onClick={() => setStockFor(null)} type="button">
              Cancel
            </button>
          </div>
        </form>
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
              value={statusFilter}
            >
              <option value="">All statuses</option>
              {PRODUCT_STATUSES.map((status) => (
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

        {filteredProducts.length > 0 && (
          <div className="product-results-summary">
            {filteredProducts.length}{" "}
            {filteredProducts.length === 1 ? "product" : "products"}
          </div>
        )}
        <ProductList
          emptyState={emptyState}
          onAddStock={openStock}
          onEdit={(productId) => openForm(productId)}
          onRemove={removeProduct}
          onView={(productId) => setActivePanel({ type: "view", productId })}
          products={filteredProducts}
          removingId={removingId}
          view={view}
        />
      </section>

      <p className="product-back-link">
        <Link href="/admin">← Back to admin overview</Link>
      </p>
    </div>
  );
}
