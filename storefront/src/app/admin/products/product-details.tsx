import Image from "next/image";
import type { ReactNode } from "react";
import type { ProductRecord } from "./product-types";

function DetailValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="product-detail-value">
      <dt>{label}</dt>
      <dd>{value.trim() || "Not provided"}</dd>
    </div>
  );
}

function DetailSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="product-detail-section">
      <h2>{title}</h2>
      <dl>{children}</dl>
    </section>
  );
}

export function ProductDetails({
  product,
  onBack,
  onEdit,
}: {
  product: ProductRecord;
  onBack: () => void;
  onEdit: () => void;
}) {
  const mainImage = product.images.find(
    (image) => image.id === product.mainImageId,
  );
  const customisationItems: {
    key: keyof ProductRecord["customisation"];
    label: string;
  }[] = [
    { key: "fragrance", label: "Fragrance" },
    { key: "colour", label: "Colour" },
    { key: "personalisedLabels", label: "Personalised labels" },
    { key: "packaging", label: "Packaging" },
    { key: "customQuantities", label: "Custom quantities" },
  ];

  return (
    <div className="product-details-page">
      <div className="product-form-toolbar">
        <div>
          <p className="admin-eyebrow">Product catalogue</p>
          <h1>{product.name}</h1>
          <p>Product details from the catalogue database.</p>
        </div>
        <div className="product-detail-toolbar-actions">
          <button
            className="product-button product-button-secondary"
            onClick={onBack}
            type="button"
          >
            Back to products
          </button>
          <button
            className="product-button product-button-primary"
            onClick={onEdit}
            type="button"
          >
            Edit product
          </button>
        </div>
      </div>

      <div className="product-session-note">
        Product changes are saved to the catalogue database.
      </div>

      <div className="product-detail-layout">
        <div className="product-detail-main">
          <DetailSection title="Basic information">
            <DetailValue label="Name" value={product.name} />
            <DetailValue label="SKU" value={product.sku} />
            <DetailValue label="Category" value={product.category} />
            <DetailValue label="Unit" value={product.unit} />
            <DetailValue label="Description" value={product.description} />
          </DetailSection>

          <DetailSection title="Pricing">
            <DetailValue label="Product Price" value={product.retailPrice} />
          </DetailSection>

          <DetailSection title="Inventory">
            <DetailValue label="Available quantity" value={product.stockQuantity} />
            <DetailValue
              label="Minimum order quantity"
              value={product.minimumOrderQuantity}
            />
          </DetailSection>

          <DetailSection title="Packed size for delivery">
            <DetailValue label="Packed weight (grams)" value={product.packedWeight} />
            <DetailValue
              label="Packed size (cm)"
              value={product.packedLength && `${product.packedLength} × ${product.packedWidth} × ${product.packedHeight}`}
            />
          </DetailSection>

          <DetailSection title="Product weight">
            <DetailValue label="Product weight" value={product.productWeight} />
            <DetailValue
              label="Product weight unit"
              value={product.productWeightUnit}
            />
          </DetailSection>

          <DetailSection title="Fragrance">
            <DetailValue
              label="Fragrance names"
              value={product.fragranceNames.join(", ")}
            />
          </DetailSection>

          <DetailSection title="Customisation">
            {customisationItems.map(({ key, label }) => (
              <DetailValue
                key={key}
                label={label}
                value={product.customisation[key] ? "Enabled" : "Disabled"}
              />
            ))}
          </DetailSection>

          <DetailSection title="Search engine details">
            <DetailValue label="Page title" value={product.seoTitle} />
            <DetailValue label="URL slug" value={product.seoSlug} />
            <DetailValue
              label="Meta description"
              value={product.seoDescription}
            />
          </DetailSection>
        </div>

        <aside className="product-detail-aside">
          <section className="product-detail-section">
            <h2>Product images</h2>
            {mainImage ? (
              <Image
                alt={`${product.name} main product image`}
                className="product-detail-main-image"
                height={220}
                src={mainImage.previewUrl}
                unoptimized
                width={220}
              />
            ) : (
              <div className="product-detail-no-image">No image added</div>
            )}
            {product.images.length > 1 && (
              <ol className="product-detail-gallery">
                {product.images.map((image, index) => (
                  <li key={image.id}>
                    <span>{index + 1}.</span> {image.name}
                    {image.id === product.mainImageId && (
                      <strong> · Main</strong>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
          <section className="product-detail-section">
            <h2>Bulk pricing</h2>
            {product.bulkPricingTiers.length ? (
              <ul className="product-detail-tier-list">
                {product.bulkPricingTiers.map((tier) => (
                  <li key={tier.id}>
                    {tier.minimumQuantity}
                    {tier.maximumQuantity
                      ? `–${tier.maximumQuantity}`
                      : " or more"}{" "}
                    · {tier.unitPrice} per unit
                  </li>
                ))}
              </ul>
            ) : (
              <p className="product-detail-empty">No tiers added.</p>
            )}
          </section>
          <section className="product-detail-section">
            <h2>Status</h2>
            <span className="product-detail-status">{product.status}</span>
          </section>
        </aside>
      </div>
    </div>
  );
}
