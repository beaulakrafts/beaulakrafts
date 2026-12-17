import Image from "next/image";
import type { ReactNode } from "react";
import { formatPrice } from "@/lib/format-price";
import type { ProductRecord } from "./product-types";

type ProductListProps = {
  emptyState: ReactNode;
  products: ProductRecord[];
  view: "table" | "grid";
  onStock: (product: ProductRecord) => void;
  onEdit: (productId: string) => void;
  onRemove: (product: ProductRecord) => void;
  onView: (productId: string) => void;
  removingId: string | null;
};

function ProductThumbnail({ product }: { product: ProductRecord }) {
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

function ProductStatus({ status }: { status: ProductRecord["status"] }) {
  const statusClass = status.toLowerCase().replace(/ /g, "-");

  return <span className={`product-status product-status-${statusClass}`}>{status}</span>;
}

function ProductActions({
  product,
  onStock,
  onEdit,
  onRemove,
  onView,
  removingId,
}: Pick<ProductListProps, "onStock" | "onEdit" | "onRemove" | "onView" | "removingId"> & {
  product: ProductRecord;
}) {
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
        aria-label={`Remove ${product.name}`}
        className="product-row-remove"
        disabled={removingId !== null}
        onClick={() => onRemove(product)}
        type="button"
      >
        {removingId === product.id ? "Removing…" : "Remove"}
      </button>
    </div>
  );
}

export function ProductList({
  emptyState,
  products,
  view,
  onStock,
  onEdit,
  onRemove,
  onView,
  removingId,
}: ProductListProps) {
  if (view === "grid") {
    return (
      <div className="product-result-grid">
        {products.length === 0
          ? emptyState
          : products.map((product) => (
              <article className="product-result-card" key={product.id}>
                <div className="product-result-card-image">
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
                    onStock={onStock}

                    onEdit={onEdit}
                    onRemove={onRemove}
                    onView={onView}
                    product={product}
                    removingId={removingId}
                  />
                </div>
              </article>
            ))}
      </div>
    );
  }

  return (
    <div className="product-table-wrap">
      <table className="product-table">
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">Photo</span></th>
            <th scope="col">Product</th>
            <th scope="col">Status</th>
            <th scope="col">Stock</th>
            <th scope="col">Category</th>
            <th scope="col">Price</th>
            <th scope="col"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {products.length === 0 ? (
            <tr>
              <td className="product-table-empty-cell" colSpan={7}>
                {emptyState}
              </td>
            </tr>
          ) : (
            products.map((product) => (
              <tr key={product.id}>
                <td>
                  <ProductThumbnail product={product} />
                </td>
                <td className="product-table-name">
                  <button onClick={() => onEdit(product.id)} type="button">{product.name}</button>
                  <small>{product.sku}</small>
                </td>
                <td>
                  <ProductStatus status={product.status} />
                </td>
                <td>{product.stockQuantity} in stock</td>
                <td>{[product.category, ...product.extraCategories].join(", ")}</td>
                <td>{formatPrice(product.retailPrice)}</td>
                <td>
                  <ProductActions
                    onStock={onStock}

                    onEdit={onEdit}
                    onRemove={onRemove}
                    onView={onView}
                    product={product}
                    removingId={removingId}
                  />
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
