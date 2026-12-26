import Image from "next/image";
import type { ReactNode } from "react";
import { formatPrice } from "@/lib/format-price";
import type { ProductRecord } from "./product-types";
import { DataTable } from "../_components/ui/data-table";
import { StatusBadge, type StatusTone } from "../_components/ui/status-badge";

type ProductListProps = {
  emptyState: ReactNode;
  products: ProductRecord[];
  view: "table" | "grid";
  onArchive: (product: ProductRecord) => void;
  onStock: (product: ProductRecord) => void;
  onEdit: (productId: string) => void;
  onRemove: (product: ProductRecord) => void;
  onView: (productId: string) => void;
  busyId: string | null;
  selectedIds: Set<string>;
  onSelect: (productId: string, selected: boolean) => void;
};

export function ProductThumbnail({ product }: { product: ProductRecord }) {
  const image = product.images.find(
    (productImage) => productImage.id === product.mainImageId,
  );

  if (!image) {
    return (
      <span
        aria-label="No product image"
        className="product-thumbnail-placeholder"
        role="img"
      >
        —
      </span>
    );
  }

  return (
    <Image
      alt={`${product.name} product image`}
      className="product-thumbnail"
      height={52}
      src={image.previewUrl}
      unoptimized
      width={52}
    />
  );
}

// Green: in the shop · yellow: no stock · blue: hidden draft · grey: archived.
const STATUS_TONES: Record<ProductRecord["status"], StatusTone> = {
  Active: "success",
  "Out of Stock": "warning",
  Draft: "info",
  Archived: "neutral",
};

export function ProductStatus({ status }: { status: ProductRecord["status"] }) {
  return <StatusBadge tone={STATUS_TONES[status] ?? "neutral"}>{status}</StatusBadge>;
}

function ProductCheckbox({
  product,
  selectedIds,
  onSelect,
}: Pick<ProductListProps, "selectedIds" | "onSelect"> & { product: ProductRecord }) {
  return (
    <label className="product-check">
      <input
        aria-label={`Select ${product.name}`}
        checked={selectedIds.has(product.id)}
        onChange={(event) => onSelect(product.id, event.target.checked)}
        type="checkbox"
      />
    </label>
  );
}

function ProductActions({
  product,
  onArchive,
  onStock,
  onEdit,
  onRemove,
  onView,
  busyId,
}: Pick<ProductListProps, "onArchive" | "onStock" | "onEdit" | "onRemove" | "onView" | "busyId"> & {
  product: ProductRecord;
}) {
  const archived = product.status === "Archived";
  return (
    <div className="product-row-actions">
      <button
        aria-label={`View ${product.name}`}
        onClick={() => onView(product.id)}
        type="button"
      >
        View
      </button>
      <button
        aria-label={`Edit ${product.name}`}
        onClick={() => onEdit(product.id)}
        type="button"
      >
        Edit
      </button>
      <button
        aria-label={`Change stock for ${product.name}`}
        onClick={() => onStock(product)}
        type="button"
      >
        Stock
      </button>
      <button
        aria-label={`${archived ? "Restore" : "Archive"} ${product.name}`}
        disabled={busyId !== null}
        onClick={() => onArchive(product)}
        type="button"
      >
        {archived ? "Restore" : "Archive"}
      </button>
      <button
        aria-label={`Remove ${product.name}`}
        className="product-row-remove"
        disabled={busyId !== null}
        onClick={() => onRemove(product)}
        type="button"
      >
        Remove
      </button>
    </div>
  );
}

export function ProductList({
  emptyState,
  products,
  view,
  onArchive,
  onStock,
  onEdit,
  onRemove,
  onView,
  busyId,
  selectedIds,
  onSelect,
}: ProductListProps) {
  if (view === "grid") {
    return (
      <div className="product-result-grid">
        {products.length === 0
          ? emptyState
          : products.map((product) => (
              <article className="product-result-card" key={product.id}>
                <div className="product-result-card-image">
                  <ProductCheckbox onSelect={onSelect} product={product} selectedIds={selectedIds} />
                  <ProductThumbnail product={product} />
                </div>
                <div className="product-result-card-body">
                  <div className="product-result-card-heading">
                    <h2>{product.name}</h2>
                    <ProductStatus status={product.status} />
                  </div>
                  <dl className="product-result-details">
                    <div>
                      <dt>SKU</dt>
                      <dd>{product.sku}</dd>
                    </div>
                    <div>
                      <dt>Category</dt>
                      <dd>{[product.category, ...product.extraCategories].join(", ")}</dd>
                    </div>
                    <div>
                      <dt>Product Price</dt>
                      <dd>{formatPrice(product.retailPrice)}</dd>
                    </div>
                    <div>
                      <dt>Available quantity</dt>
                      <dd>{product.stockQuantity}</dd>
                    </div>
                  </dl>
                  <ProductActions
                    onArchive={onArchive}
                    onStock={onStock}
                    onEdit={onEdit}
                    onRemove={onRemove}
                    onView={onView}
                    product={product}
                    busyId={busyId}
                  />
                </div>
              </article>
            ))}
      </div>
    );
  }

  return (
    <div className="product-data-table">
      <DataTable
        columns={[
          {
            key: "select",
            header: "Select",
            hideHeader: true,
            cell: (product) => <ProductCheckbox onSelect={onSelect} product={product} selectedIds={selectedIds} />,
          },
          { key: "photo", header: "Photo", hideHeader: true, cell: (product) => <ProductThumbnail product={product} /> },
          {
            key: "product",
            header: "Product",
            cell: (product) => (
              <span className="product-table-name">
                <button onClick={() => onEdit(product.id)} type="button">{product.name}</button>
                <small>{product.sku}</small>
              </span>
            ),
          },
          { key: "status", header: "Status", cell: (product) => <ProductStatus status={product.status} /> },
          { key: "stock", header: "Stock", nowrap: true, cell: (product) => `${product.stockQuantity} in stock` },
          {
            key: "category",
            header: "Category",
            cell: (product) => [product.category, ...product.extraCategories].join(", "),
          },
          { key: "price", header: "Price", align: "end", cell: (product) => formatPrice(product.retailPrice) },
          {
            key: "actions",
            header: "Actions",
            hideHeader: true,
            cell: (product) => (
              <ProductActions
                onArchive={onArchive}
                onStock={onStock}
                onEdit={onEdit}
                onRemove={onRemove}
                onView={onView}
                product={product}
                busyId={busyId}
              />
            ),
          },
        ]}
        empty={emptyState}
        label="Products"
        rowKey={(product) => product.id}
        rows={products}
      />
    </div>
  );
}
