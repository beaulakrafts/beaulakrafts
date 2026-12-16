import Image from "next/image";
import type { ProductFormValues } from "./product-types";

const unavailableValues = new Set(["not provided", "n/a", "null", "undefined"]);

function displayText(value: unknown): string | undefined {
  const text =
    typeof value === "string"
      ? value.trim()
      : typeof value === "number" && Number.isFinite(value)
        ? String(value)
        : "";

  return text && !unavailableValues.has(text.toLowerCase())
    ? text
    : undefined;
}

function displayTextList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return value
    .map(displayText)
    .filter((item): item is string => item !== undefined);
}

export function ProductPreview({ values }: { values: ProductFormValues }) {
  const images = Array.isArray(values.images) ? values.images : [];
  const mainImageId = displayText(values.mainImageId);
  const mainImage = images.find(
    (image) =>
      image &&
      displayText(image.id) === mainImageId &&
      displayText(image.previewUrl) !== undefined,
  );
  const name = displayText(values.name) ?? "Product name";
  const description = displayText(values.description);
  const category = displayText(values.category);
  const retailPrice = displayText(values.retailPrice);
  const fragranceNames = displayTextList(values.fragranceNames);
  const productWeight = displayText(values.productWeight);
  const productWeightUnit = displayText(values.productWeightUnit);
  const weight =
    productWeight && productWeightUnit
      ? `${productWeight} ${productWeightUnit}`
      : undefined;

  return (
    <section aria-label="Customer-facing product preview" className="product-preview">
      <div className="product-preview-heading">
        <div>
          <h2>Customer-facing preview</h2>
          <p>Updates as you edit. This preview is not saved or published.</p>
        </div>
      </div>
      <article className="product-preview-card">
        <div className="product-preview-image">
          {mainImage ? (
            <Image
              alt={name ? `${name} product image` : "Product image preview"}
              height={360}
              src={mainImage.previewUrl}
              unoptimized
              width={360}
            />
          ) : (
            <span>No main image selected</span>
          )}
        </div>
        <div className="product-preview-content">
          {category && (
            <p className="product-preview-category">{category}</p>
          )}
          <h3>{name || "Product name"}</h3>
          {description && <p>{description}</p>}
          <strong>
            {retailPrice
              ? `Product Price: ${retailPrice}`
              : "Product Price not set"}
          </strong>
          {fragranceNames.length > 0 && (
            <p>Fragrance: {fragranceNames.join(", ")}</p>
          )}
          {weight && <p>Weight: {weight}</p>}
        </div>
      </article>
    </section>
  );
}
