"use client";

import Image from "next/image";
import {
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  PRODUCT_EDITABLE_STATUSES,
  PRODUCT_UNITS,
  stockQuantityError,
  PRODUCT_WEIGHT_UNITS,
  type BulkPricingTier,
  type CustomisationKey,
  type ProductFormValues,
  type ProductImageFile,
} from "./product-types";
import { ProductMultiSelect } from "./product-multi-select";
import { ProductSearchSelect } from "./product-search-select";
import { ProductPhotoEditor } from "./product-photo-editor";
import { ProductPreview } from "./product-preview";
import type { PhotoEdit } from "./photo-edit";

type FieldErrors = Record<string, string>;

type ProductFormProps = {
  initialValues: ProductFormValues;
  existingSkus: string[];
  fragranceOptions: string[];
  categoryOptions: string[];
  onCancel: () => void;
  onCreateImage: (file: File) => ProductImageFile;
  onSave: (values: ProductFormValues, originalBulkPricingTierIds: string[], addStock: number) => Promise<void>;
};

type FieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  required?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  type?: "text" | "number" | "url";
  min?: number;
  step?: number;
};

function TextField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  required = false,
  readOnly = false,
  placeholder,
  type = "text",
  min,
  step,
}: FieldProps) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;

  return (
    <div className="product-field">
      <label htmlFor={id}>
        {label}
        {required && <span className="product-required"> *</span>}
      </label>
      <input
        aria-describedby={describedBy}
        aria-invalid={Boolean(error)}
        aria-required={required}
        id={id}
        min={min}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        readOnly={readOnly}
        step={step}
        type={type}
        value={value}
      />
      {error && (
        <span className="product-field-error" id={`${id}-error`}>
          {error}
        </span>
      )}
      {!error && hint && (
        <span className="product-field-hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
    </div>
  );
}

function TextareaField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  placeholder,
}: Omit<FieldProps, "type" | "min" | "step" | "required">) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;

  return (
    <div className="product-field product-field-wide">
      <label htmlFor={id}>{label}</label>
      <textarea
        aria-describedby={describedBy}
        aria-invalid={Boolean(error)}
        id={id}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={4}
        value={value}
      />
      {error && (
        <span className="product-field-error" id={`${id}-error`}>
          {error}
        </span>
      )}
      {!error && hint && (
        <span className="product-field-hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
    </div>
  );
}

type SelectFieldProps = Omit<FieldProps, "type" | "min" | "step"> & {
  options: { label: string; value: string }[];
};

function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  error,
  required = false,
}: SelectFieldProps) {
  const describedBy = error ? `${id}-error` : undefined;

  return (
    <div className="product-field">
      <label htmlFor={id}>
        {label}
        {required && <span className="product-required"> *</span>}
      </label>
      <select
        aria-describedby={describedBy}
        aria-invalid={Boolean(error)}
        aria-required={required}
        id={id}
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        {options.map((option) => (
          <option key={option.value || "empty"} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error && (
        <span className="product-field-error" id={`${id}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}

function ProductFormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="product-form-section">
      <div className="product-form-section-heading">
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      <div className="product-form-fields">{children}</div>
    </section>
  );
}

const numericFields = [
  { key: "retailPrice", label: "Product Price", required: true, integer: false },
  {
    key: "minimumOrderQuantity",
    label: "Minimum order quantity",
    required: false,
    integer: true,
    minimum: 1,
  },
  {
    key: "productWeight",
    label: "Product weight",
    required: false,
    integer: false,
  },
] as const;

function validateProduct(
  values: ProductFormValues,
  existingSkus: string[],
): FieldErrors {
  const errors: FieldErrors = {};

  if (!values.name.trim()) errors.name = "Enter a product name.";
  if (!values.sku.trim()) {
    errors.sku = "Enter a SKU.";
  } else if (
    existingSkus.some(
      (sku) => sku.trim().toLowerCase() === values.sku.trim().toLowerCase(),
    )
  ) {
    errors.sku = "This SKU is already in use.";
  }
  if (!values.category.trim()) errors.category = "Enter a category.";
  if (!values.unit) errors.unit = "Choose a unit.";

  for (const field of numericFields) {
    const rawValue = values[field.key].trim();
    const minimum = "minimum" in field ? field.minimum : 0;
    if (!rawValue) {
      if (field.required) errors[field.key] = `${field.label} is required.`;
      continue;
    }

    const numberValue = Number(rawValue);
    if (
      !Number.isFinite(numberValue) ||
      numberValue < minimum ||
      (field.integer && !Number.isInteger(numberValue))
    ) {
      errors[field.key] = field.integer
        ? `${field.label} must be a whole number greater than or equal to ${minimum}.`
        : `${field.label} must be a number greater than or equal to 0.`;
    }
  }

  if (values.productWeight.trim() && !values.productWeightUnit) {
    errors.productWeightUnit = "Choose a unit for the product weight.";
  } else if (
    values.productWeight.trim() &&
    Number(values.productWeight) <= 0
  ) {
    errors.productWeight = "Product weight must be greater than 0.";
  }

  const tierRanges: { id: string; minimum: number; maximum: number }[] = [];
  for (const tier of values.bulkPricingTiers) {
    const minKey = `tier-${tier.id}-minimumQuantity`;
    const maxKey = `tier-${tier.id}-maximumQuantity`;
    const priceKey = `tier-${tier.id}-unitPrice`;
    const hasMinimum = Boolean(tier.minimumQuantity.trim());
    const hasMaximum = Boolean(tier.maximumQuantity.trim());
    const hasPrice = Boolean(tier.unitPrice.trim());

    if (!hasMinimum) errors[minKey] = "Enter a minimum quantity.";
    if (!hasPrice) errors[priceKey] = "Enter a tier price.";

    let minimum: number | undefined;
    if (hasMinimum) {
      const parsedMinimum = Number(tier.minimumQuantity);
      if (!Number.isInteger(parsedMinimum) || parsedMinimum < 1) {
        errors[minKey] = "Use a whole quantity of at least 1.";
      } else {
        minimum = parsedMinimum;
      }
    }

    let maximum: number | undefined;
    if (hasMaximum) {
      const parsedMaximum = Number(tier.maximumQuantity);
      if (!Number.isInteger(parsedMaximum) || parsedMaximum < 1) {
        errors[maxKey] = "Use a whole quantity of at least 1.";
      } else if (minimum !== undefined && parsedMaximum < minimum) {
        errors[maxKey] = "Maximum quantity must be at least the minimum.";
      } else {
        maximum = parsedMaximum;
      }
    }

    if (hasPrice) {
      const price = Number(tier.unitPrice);
      if (!Number.isFinite(price) || price < 0) {
        errors[priceKey] = "Enter a valid non-negative price.";
      }
    }

    if (minimum !== undefined && (!hasMaximum || maximum !== undefined)) {
      tierRanges.push({
        id: tier.id,
        minimum,
        maximum: maximum ?? Number.POSITIVE_INFINITY,
      });
    }
  }

  for (let first = 0; first < tierRanges.length; first += 1) {
    for (let second = first + 1; second < tierRanges.length; second += 1) {
      const left = tierRanges[first];
      const right = tierRanges[second];
      if (left.minimum <= right.maximum && right.minimum <= left.maximum) {
        errors[`tier-${left.id}-range`] = "This range overlaps another tier.";
        errors[`tier-${right.id}-range`] = "This range overlaps another tier.";
      }
    }
  }

  if (values.images.length && !values.images.some((image) => image.id === values.mainImageId)) {
    errors.images = "Choose a main image.";
  }

  return errors;
}

const customisationOptions: {
  key: CustomisationKey;
  label: string;
  description: string;
}[] = [
  {
    key: "fragrance",
    label: "Fragrance",
    description: "Offer a choice of fragrance.",
  },
  {
    key: "colour",
    label: "Colour",
    description: "Allow colour selection.",
  },
  {
    key: "personalisedLabels",
    label: "Personalised labels",
    description: "Allow a personal label message.",
  },
  {
    key: "packaging",
    label: "Packaging",
    description: "Offer packaging options.",
  },
  {
    key: "customQuantities",
    label: "Custom quantities",
    description: "Allow a requested quantity.",
  },
];

export function ProductForm({
  initialValues,
  existingSkus,
  fragranceOptions,
  categoryOptions,
  onCancel,
  onCreateImage,
  onSave,
}: ProductFormProps) {
  const [values, setValues] = useState(initialValues);
  const [originalBulkPricingTierIds] = useState(() =>
    initialValues.bulkPricingTiers.map((tier) => tier.id),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState("");
  const [saving, setSaving] = useState(false);
  const [addStock, setAddStock] = useState("");
  const [imageError, setImageError] = useState("");
  // Photos waiting in the editor; the first one is open.
  const [editQueue, setEditQueue] = useState<{ ids: string[]; total: number } | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const submitLock = useRef(false);

  function updateField<Key extends keyof ProductFormValues>(
    key: Key,
    value: ProductFormValues[Key],
  ) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function handleImageUpload(event: ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(event.currentTarget.files ?? []);
    const supportedTypes = new Set([
      "image/avif",
      "image/gif",
      "image/jpeg",
      "image/png",
      "image/webp",
    ]);
    const validationErrors: string[] = [];
    const validFiles = selectedFiles.filter((file) => {
      if (!supportedTypes.has(file.type)) {
        validationErrors.push(`${file.name}: choose JPEG, PNG, GIF, WebP or AVIF.`);
        return false;
      }
      if (file.size < 1) {
        validationErrors.push(`${file.name}: the file is empty.`);
        return false;
      }
      if (file.size > 25 * 1024 * 1024) {
        validationErrors.push(`${file.name}: file size must be 25 MB or less.`);
        return false;
      }
      return true;
    });

    const availableSlots = 10 - values.images.length;
    if (validFiles.length > availableSlots) {
      validationErrors.push("A product can have up to 10 images.");
    }

    const acceptedFiles = validFiles.slice(0, Math.max(0, availableSlots));
    setImageError(validationErrors.join(" "));
    setErrors((current) => {
      const next = { ...current };
      delete next.images;
      return next;
    });

    if (!acceptedFiles.length) {
      event.currentTarget.value = "";
      return;
    }

    const addedImages = acceptedFiles.map(onCreateImage);
    setValues((current) => ({
      ...current,
      images: [...current.images, ...addedImages],
      mainImageId: current.mainImageId || addedImages[0]?.id || "",
    }));
    setEditQueue({ ids: addedImages.map((image) => image.id), total: addedImages.length });
    event.currentTarget.value = "";
  }

  function nextPhoto() {
    setEditQueue((current) =>
      current && current.ids.length > 1 ? { ...current, ids: current.ids.slice(1) } : null,
    );
  }

  function applyPhotoEdit(imageId: string, file: File, edit: PhotoEdit) {
    const { previewUrl } = onCreateImage(file);
    setValues((current) => ({
      ...current,
      images: current.images.map((image) =>
        image.id === imageId
          ? { ...image, file, previewUrl, edit, original: image.original ?? image.file }
          : image,
      ),
    }));
    nextPhoto();
  }

  function removeImage(imageId: string) {
    setValues((current) => {
      const images = current.images.filter((image) => image.id !== imageId);
      return {
        ...current,
        images,
        mainImageId:
          current.mainImageId === imageId
            ? images[0]?.id ?? ""
            : current.mainImageId,
      };
    });
  }

  function moveImage(imageIndex: number, direction: -1 | 1) {
    setValues((current) => {
      const destination = imageIndex + direction;
      if (destination < 0 || destination >= current.images.length) return current;
      const images = [...current.images];
      [images[imageIndex], images[destination]] = [
        images[destination],
        images[imageIndex],
      ];
      return { ...current, images };
    });
  }

  function updateTier(tierId: string, key: keyof BulkPricingTier, value: string) {
    updateField(
      "bulkPricingTiers",
      values.bulkPricingTiers.map((tier) =>
        tier.id === tierId ? { ...tier, [key]: value } : tier,
      ),
    );
    setErrors((current) => {
      const next = { ...current };
      delete next[`tier-${tierId}-minimumQuantity`];
      delete next[`tier-${tierId}-maximumQuantity`];
      delete next[`tier-${tierId}-unitPrice`];
      delete next[`tier-${tierId}-range`];
      for (const key of Object.keys(next)) {
        if (key.startsWith("tier-") && key.endsWith("-range")) delete next[key];
      }
      return next;
    });
  }

  function addTier() {
    const tier: BulkPricingTier = {
      id: crypto.randomUUID(),
      minimumQuantity: "",
      maximumQuantity: "",
      unitPrice: "",
    };
    updateField("bulkPricingTiers", [...values.bulkPricingTiers, tier]);
  }

  function removeTier(tierId: string) {
    updateField(
      "bulkPricingTiers",
      values.bulkPricingTiers.filter((tier) => tier.id !== tierId),
    );
    setErrors((current) => {
      const next = { ...current };
      delete next[`tier-${tierId}-minimumQuantity`];
      delete next[`tier-${tierId}-maximumQuantity`];
      delete next[`tier-${tierId}-unitPrice`];
      delete next[`tier-${tierId}-range`];
      for (const key of Object.keys(next)) {
        if (key.startsWith("tier-") && key.endsWith("-range")) delete next[key];
      }
      return next;
    });
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitLock.current) return;
    const validationErrors = validateProduct(values, existingSkus);
    const stockError = addStock.trim() ? stockQuantityError(addStock) : "";
    if (stockError) validationErrors.addStock = stockError;
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length) {
      setSubmitError("Review the highlighted fields before saving.");
      return;
    }
    submitLock.current = true;
    setSaving(true);
    setSubmitError("");
    try {
      await onSave(values, originalBulkPricingTierIds, addStock.trim() ? Number(addStock) : 0);
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : "The product could not be saved.",
      );
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  }

  function cancelForm() {
    onCancel();
  }

  const editingImage = editQueue
    ? values.images.find((image) => image.id === editQueue.ids[0])
    : undefined;
  const editingFile = editingImage?.original ?? editingImage?.file;

  return (
    <>
    {editQueue && editingImage && editingFile && (
      <ProductPhotoEditor
        file={editingFile}
        initialEdit={editingImage.edit}
        key={editingImage.id}
        onApply={(file, edit) => applyPhotoEdit(editingImage.id, file, edit)}
        onClose={() => setEditQueue(null)}
        onSkip={nextPhoto}
        progress={editQueue.total > 1 ? `Photo ${editQueue.total - editQueue.ids.length + 1} of ${editQueue.total}` : undefined}
        skipLabel={editingImage.edit ? "Keep as it was" : "Use without edits"}
      />
    )}
    <form className="product-form" onSubmit={submitForm}>
      <div className="product-form-toolbar">
        <div>
          <p className="admin-eyebrow">Product catalogue</p>
          <h1>{initialValues.name ? "Edit product" : "Add product"}</h1>
          <p>Enter only confirmed product details. Optional fields can be left blank.</p>
        </div>
        <button className="product-button product-button-secondary" onClick={cancelForm} type="button">
          Cancel
        </button>
      </div>

      <div className="product-session-note">
        Product changes are saved to the catalogue database.
      </div>

      {submitError && (
        <p className="product-submit-error" role="alert">
          {submitError}
        </p>
      )}

      <ProductFormSection title="Basic information" description="Core product details and organisation.">
        <TextField
          error={errors.name}
          id="product-name"
          label="Name"
          onChange={(value) => updateField("name", value)}
          required
          value={values.name}
        />
        <TextField
          error={errors.sku}
          id="product-sku"
          label="SKU"
          onChange={(value) => updateField("sku", value)}
          required
          value={values.sku}
        />
        <TextareaField
          id="product-description"
          label="Description"
          onChange={(value) => updateField("description", value)}
          value={values.description}
        />
        <ProductSearchSelect
          error={errors.category}
          id="product-category"
          label="Category"
          onChange={(value) => updateField("category", value)}
          options={categoryOptions}
          placeholder={
            categoryOptions.length
              ? "Search categories"
              : "No active categories"
          }
          required
          hint={
            categoryOptions.length
              ? undefined
              : "Add an active category before creating products."
          }
          value={values.category}
        />
        <SelectField
          error={errors.unit}
          id="product-unit"
          label="Unit"
          onChange={(value) =>
            updateField(
              "unit",
              PRODUCT_UNITS.find((unit) => unit === value) ?? "",
            )
          }
          options={[
            { value: "", label: "Choose a unit" },
            ...PRODUCT_UNITS.map((unit) => ({ value: unit, label: unit })),
          ]}
          required
          value={values.unit}
        />
      </ProductFormSection>

      <ProductFormSection
        title="Images"
        description="Select multiple images, choose the main image and arrange the gallery."
      >
        <div className="product-field product-field-wide">
          <span className="product-field-title" id="product-images-title">Product photos</span>
          <input
            accept="image/avif,image/gif,image/jpeg,image/png,image/webp"
            aria-describedby={imageError ? "product-images-title product-images-error" : "product-images-title"}
            aria-invalid={Boolean(imageError)}
            className="product-file-input"
            id="product-images"
            multiple
            onChange={handleImageUpload}
            ref={uploadInput}
            type="file"
          />
          <label className="product-button product-button-primary product-file-button" htmlFor="product-images">
            <span aria-hidden="true">+</span> Choose photos
          </label>
          <p className="product-field-hint">
            JPEG, PNG, GIF, WebP or AVIF; 25 MB maximum per file. Up to 10 images. You can crop, turn and brighten each photo before it is uploaded.
          </p>
          {imageError && (
            <span className="product-field-error" id="product-images-error" role="alert">
              {imageError}
            </span>
          )}
          {errors.images && <span className="product-field-error">{errors.images}</span>}
          {values.images.length > 0 && (
            <ol className="product-image-list">
              {values.images.map((image, index) => (
                <li className="product-image-item" key={image.id}>
                  <Image
                    alt=""
                    height={58}
                    src={image.previewUrl}
                    unoptimized
                    width={58}
                  />
                  <span className="product-image-name">{image.name}</span>
                  <label className="product-main-image-choice">
                    <input
                      checked={values.mainImageId === image.id}
                      name="main-product-image"
                      onChange={() => updateField("mainImageId", image.id)}
                      type="radio"
                    />
                    {values.mainImageId === image.id ? "Selected main image" : "Set as main"}
                  </label>
                  <div className="product-image-order">
                    <button
                      aria-label={`Move ${image.name} up`}
                      disabled={index === 0}
                      onClick={() => moveImage(index, -1)}
                      type="button"
                    >
                      ↑
                    </button>
                    <button
                      aria-label={`Move ${image.name} down`}
                      disabled={index === values.images.length - 1}
                      onClick={() => moveImage(index, 1)}
                      type="button"
                    >
                      ↓
                    </button>
                  </div>
                  <div className="product-image-actions">
                  {image.file && (
                    <button
                      aria-label={`Edit ${image.name}`}
                      className="product-button product-button-secondary"
                      onClick={() => setEditQueue({ ids: [image.id], total: 1 })}
                      type="button"
                    >
                      Edit photo
                    </button>
                  )}
                  <button
                    aria-label={`Remove ${image.name}`}
                    className="product-remove-image"
                    onClick={() => removeImage(image.id)}
                    type="button"
                  >
                    Remove
                  </button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </ProductFormSection>

      <ProductFormSection title="Pricing" description="Enter the confirmed Product Price and optional bulk tiers.">
        <TextField
          error={errors.retailPrice}
          id="product-retail-price"
          label="Product Price"
          min={0}
          onChange={(value) => updateField("retailPrice", value)}
          required
          step={0.01}
          type="number"
          value={values.retailPrice}
        />
        <div className="product-field product-field-wide">
          <div className="product-subsection-heading">
            <div>
              <h3>Bulk pricing tiers</h3>
              <p>Optional quantity-based prices.</p>
            </div>
            <button
              className="product-button product-button-secondary"
              onClick={addTier}
              type="button"
            >
              Add tier
            </button>
          </div>
          {values.bulkPricingTiers.length === 0 ? (
            <p className="product-inline-empty">No bulk pricing tiers added.</p>
          ) : (
            <div className="product-tier-list">
              {values.bulkPricingTiers.map((tier, index) => (
                <div className="product-tier-row" key={tier.id}>
                  <span className="product-tier-number">Tier {index + 1}</span>
                  <TextField
                    error={errors[`tier-${tier.id}-minimumQuantity`]}
                    id={`tier-${tier.id}-minimum`}
                    label="Minimum quantity"
                    min={1}
                    onChange={(value) => updateTier(tier.id, "minimumQuantity", value)}
                    step={1}
                    type="number"
                    value={tier.minimumQuantity}
                  />
                  <TextField
                    error={errors[`tier-${tier.id}-maximumQuantity`]}
                    id={`tier-${tier.id}-maximum`}
                    label="Maximum quantity (optional)"
                    min={1}
                    onChange={(value) => updateTier(tier.id, "maximumQuantity", value)}
                    step={1}
                    type="number"
                    value={tier.maximumQuantity}
                  />
                  <TextField
                    error={errors[`tier-${tier.id}-unitPrice`]}
                    id={`tier-${tier.id}-price`}
                    label="Unit price"
                    min={0}
                    onChange={(value) => updateTier(tier.id, "unitPrice", value)}
                    step={0.01}
                    type="number"
                    value={tier.unitPrice}
                  />
                  <button
                    aria-label={`Remove tier ${index + 1}`}
                    className="product-remove-tier"
                    onClick={() => removeTier(tier.id)}
                    type="button"
                  >
                    Remove
                  </button>
                  {errors[`tier-${tier.id}-range`] && (
                    <span className="product-field-error product-tier-range-error">
                      {errors[`tier-${tier.id}-range`]}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </ProductFormSection>

      <ProductFormSection
        title="Stock"
        description="Products with no stock are hidden from your shop."
      >
        <TextField
          id="product-available-quantity"
          label="Available quantity"
          hint="What customers can buy now."
          onChange={() => undefined}
          readOnly
          type="number"
          value={values.stockQuantity}
        />
        <TextField
          error={errors.addStock}
          id="product-add-stock"
          label="Add stock"
          hint="How many more you have ready to sell. Added when you save. To reduce stock, use the Stock button in the product list."
          min={1}
          onChange={(value) => {
            setAddStock(value);
            setErrors((current) => {
              const next = { ...current };
              delete next.addStock;
              return next;
            });
          }}
          step={1}
          type="number"
          value={addStock}
        />
        <TextField
          error={errors.minimumOrderQuantity}
          id="product-min-order"
          label="Minimum order quantity"
          min={1}
          onChange={(value) => updateField("minimumOrderQuantity", value)}
          step={1}
          type="number"
          value={values.minimumOrderQuantity}
        />
      </ProductFormSection>

      <ProductFormSection title="Product weight" description="Optional.">
        <TextField
          error={errors.productWeight}
          id="product-weight"
          label="Product weight"
          min={0}
          onChange={(value) => updateField("productWeight", value)}
          step={0.001}
          type="number"
          value={values.productWeight}
        />
        <SelectField
          error={errors.productWeightUnit}
          id="product-weight-unit"
          label="Product weight unit"
          onChange={(value) => updateField("productWeightUnit", value)}
          options={[
            { value: "", label: "Choose a unit" },
            ...PRODUCT_WEIGHT_UNITS.map((unit) => ({
              value: unit.value,
              label: unit.label,
            })),
          ]}
          required={Boolean(values.productWeight.trim())}
          value={values.productWeightUnit}
        />
      </ProductFormSection>

      <ProductFormSection
        title="Fragrance"
        description="Choose existing fragrance records available for this product."
      >
        <ProductMultiSelect
          id="product-fragrance-names"
          label="Fragrance names"
          onChange={(fragranceNames) => updateField("fragranceNames", fragranceNames)}
          options={fragranceOptions}
          placeholder="Search available fragrances"
          values={values.fragranceNames}
        />
      </ProductFormSection>

      <ProductFormSection
        title="Customisation"
        description="Enable each option independently when it applies."
      >
        <div className="product-customisation-list product-field-wide">
          {customisationOptions.map((option) => (
            <label className="product-switch-row" key={option.key}>
              <span>
                <strong>{option.label}</strong>
                <small>{option.description}</small>
              </span>
              <input
                aria-label={option.label}
                checked={values.customisation[option.key]}
                onChange={(event) =>
                  updateField("customisation", {
                    ...values.customisation,
                    [option.key]: event.target.checked,
                  })
                }
                role="switch"
                type="checkbox"
              />
            </label>
          ))}
        </div>
      </ProductFormSection>

      <ProductFormSection title="Product status" description="Choose the current catalogue status.">
        <SelectField
          id="product-status"
          label="Status"
          onChange={(value) =>
            updateField(
              "status",
              PRODUCT_EDITABLE_STATUSES.find((status) => status === value) ?? "Draft",
            )
          }
          options={PRODUCT_EDITABLE_STATUSES.map((status) => ({
            label: status,
            value: status,
          }))}
          value={values.status}
        />
      </ProductFormSection>

      <ProductFormSection title="SEO" description="Optional metadata for product pages.">
        <TextField
          id="product-seo-title"
          label="Page title"
          onChange={(value) => updateField("seoTitle", value)}
          value={values.seoTitle}
        />
        <TextField
          id="product-seo-slug"
          label="URL slug"
          onChange={(value) => updateField("seoSlug", value)}
          value={values.seoSlug}
        />
        <TextareaField
          id="product-seo-description"
          label="Meta description"
          onChange={(value) => updateField("seoDescription", value)}
          value={values.seoDescription}
        />
      </ProductFormSection>

      <ProductPreview values={values} />

      <div className="product-form-actions">
        <button className="product-button product-button-secondary" onClick={cancelForm} type="button">
          Cancel
        </button>
        <button className="product-button product-button-primary" disabled={saving} type="submit">
          {saving
            ? values.images.some((image) => image.file)
              ? "Uploading images & saving…"
              : "Saving…"
            : "Save product"}
        </button>
      </div>
    </form>
    </>
  );
}
