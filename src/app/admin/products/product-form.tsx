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
  PRODUCT_TAGS,
  PRODUCT_UNITS,
  stockQuantityError,
  type BulkPricingTier,
  type ProductFormValues,
  type ProductImageFile,
  type ProductTag,
} from "./product-types";
import { ProductMultiSelect } from "./product-multi-select";
import { ProductPhotoEditor } from "./product-photo-editor";
import { ImagePicker } from "../images/image-picker";
import type { LibraryImage } from "../images/library-image";
import { readColours } from "@/lib/colours";
import type { PhotoEdit } from "./photo-edit";
import { SaveBar } from "../_components/ui/save-bar";

type FieldErrors = Record<string, string>;

type ProductFormProps = {
  initialValues: ProductFormValues;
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
  { key: "retailPrice", label: "Price", required: true, integer: false },
  {
    key: "minimumOrderQuantity",
    label: "Minimum order quantity",
    required: false,
    integer: true,
    minimum: 1,
  },
  {
    key: "productWeight",
    label: "Weight",
    required: false,
    integer: false,
  },
] as const;

function validateProduct(values: ProductFormValues): FieldErrors {
  const errors: FieldErrors = {};

  if (!values.name.trim()) errors.name = "Enter a product name.";
  if (!values.category.trim()) errors.category = "Choose a category.";
  if (!values.unit) errors.unit = "Choose a unit.";
  const colourError = readColours(values.colours).error;
  if (colourError) errors.colours = colourError;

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

  if (values.productWeight.trim() && Number(values.productWeight) <= 0) {
    errors.productWeight = "Weight must be greater than 0.";
  }

  const size = [values.sizeLength, values.sizeWidth, values.sizeHeight].map((value) => value.trim());
  if (size.some((value) => value && !(Number(value) > 0))) {
    errors.sizeLength = "Each size must be a number greater than 0.";
  } else if (size.some(Boolean) && !size.every(Boolean)) {
    errors.sizeLength = "Enter the length, width and height, or leave all three empty.";
  }
  const burnTime = values.burnTimeHours.trim();
  if (burnTime && !(/^[1-9]\d*$/.test(burnTime) && Number(burnTime) <= 500)) {
    errors.burnTimeHours = "Enter whole hours from 1 to 500, or leave it empty.";
  }
  if (values.careInstructions.length > 1000) {
    errors.careInstructions = "Keep care instructions under 1,000 characters.";
  }
  if (values.seoTitle.length > 70) errors.seoTitle = "Keep the search title under 70 characters.";
  if (values.seoDescription.length > 160) {
    errors.seoDescription = "Keep the search description under 160 characters.";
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

  return errors;
}

// The form works in grams and shows the main photo first, as the shop does.
function prepareValues(values: ProductFormValues): ProductFormValues {
  const main = values.images.find((image) => image.id === values.mainImageId);
  const inKg = values.productWeightUnit === "kg" && values.productWeight.trim() !== "";
  return {
    ...values,
    images: main ? [main, ...values.images.filter((image) => image !== main)] : values.images,
    productWeight: inKg ? String(Math.round(Number(values.productWeight) * 1_000_000) / 1000) : values.productWeight,
    productWeightUnit: values.productWeight.trim() ? "g" : "",
  };
}

export function ProductForm({
  initialValues,
  fragranceOptions,
  categoryOptions,
  onCancel,
  onCreateImage,
  onSave,
}: ProductFormProps) {
  const [values, setValues] = useState(() => prepareValues(initialValues));
  const isNew = !initialValues.name;
  const [moreOpen, setMoreOpen] = useState(
    () => initialValues.unit !== "Piece" || initialValues.minimumOrderQuantity !== "1" ||
      initialValues.bulkPricingTiers.length > 0 || initialValues.colours !== "" ||
      initialValues.seoTitle !== "" || initialValues.seoDescription !== "",
  );
  const [originalBulkPricingTierIds] = useState(() =>
    initialValues.bulkPricingTiers.map((tier) => tier.id),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState("");
  const [saving, setSaving] = useState(false);
  const [addStock, setAddStock] = useState("");
  const [imageError, setImageError] = useState("");
  const [choosing, setChoosing] = useState(false);
  // Photos waiting in the editor; the first one is open.
  const [editQueue, setEditQueue] = useState<{ ids: string[]; total: number } | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const submitLock = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  // What the form held when it opened, to tell when something has changed.
  const [startingValues] = useState(() => JSON.stringify(prepareValues(initialValues)));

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

    if (!acceptedFiles.length) {
      event.currentTarget.value = "";
      return;
    }

    const addedImages = acceptedFiles.map(onCreateImage);
    setValues((current) => ({
      ...current,
      images: [...current.images, ...addedImages],
    }));
    setEditQueue({ ids: addedImages.map((image) => image.id), total: addedImages.length });
    event.currentTarget.value = "";
  }

  function addLibraryImages(chosen: LibraryImage[]) {
    updateField("images", [
      ...values.images,
      ...chosen.map(({ id, name, url }) => ({
        id: crypto.randomUUID(),
        name,
        previewUrl: url,
        mediaAssetId: id,
      })),
    ]);
    setImageError("");
    setChoosing(false);
  }

  function nextPhoto() {
    setEditQueue((current) =>
      current && current.ids.length > 1 ? { ...current, ids: current.ids.slice(1) } : null,
    );
  }

  function applyPhotoEdit(imageId: string, file: File, edit: PhotoEdit, original: File) {
    const { previewUrl } = onCreateImage(file);
    setValues((current) => ({
      ...current,
      images: current.images.map((image) =>
        image.id === imageId
          ? { ...image, file, previewUrl, edit, original }
          : image,
      ),
    }));
    nextPhoto();
  }

  function removeImage(imageId: string) {
    updateField("images", values.images.filter((image) => image.id !== imageId));
  }

  function makeMain(image: ProductImageFile) {
    updateField("images", [image, ...values.images.filter((other) => other.id !== image.id)]);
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
    const validationErrors = validateProduct(values);
    const stockError = addStock.trim() ? stockQuantityError(addStock) : "";
    if (stockError) validationErrors.addStock = stockError;
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length) {
      if (Object.keys(validationErrors).some((key) => key.startsWith("tier-") || ["unit", "minimumOrderQuantity", "colours", "seoTitle", "seoDescription"].includes(key))) {
        setMoreOpen(true);
      }
      setSubmitError("Check the highlighted boxes before saving.");
      return;
    }
    submitLock.current = true;
    setSaving(true);
    setSubmitError("");
    try {
      await onSave({ ...values, mainImageId: values.images[0]?.id ?? "" }, originalBulkPricingTierIds, addStock.trim() ? Number(addStock) : 0);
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

  // Puts every box back as it was when the form opened.
  function discardChanges() {
    setValues(prepareValues(initialValues));
    setAddStock("");
    setErrors({});
    setSubmitError("");
    setImageError("");
  }

  const changed = JSON.stringify(values) !== startingValues || addStock.trim() !== "";
  const saveLabel = saving
    ? values.images.some((image) => image.file)
      ? "Uploading images & saving…"
      : "Saving…"
    : "Save product";

  const editingImage = editQueue
    ? values.images.find((image) => image.id === editQueue.ids[0])
    : undefined;
  const editingFile = editingImage?.original ?? editingImage?.file;

  return (
    <>
    {choosing && (
      <ImagePicker
        limit={10 - values.images.length}
        onChoose={addLibraryImages}
        onClose={() => setChoosing(false)}
        usedIds={values.images.flatMap(({ mediaAssetId }) => mediaAssetId ?? [])}
      />
    )}
    {editQueue && editingImage && editingFile && (
      <ProductPhotoEditor
        file={editingFile}
        initialEdit={editingImage.edit}
        key={editingImage.id}
        onApply={(file, edit, source) => applyPhotoEdit(editingImage.id, file, edit, source)}
        onClose={() => setEditQueue(null)}
        onSkip={nextPhoto}
        progress={editQueue.total > 1 ? `Photo ${editQueue.total - editQueue.ids.length + 1} of ${editQueue.total}` : undefined}
        skipLabel={editingImage.edit ? "Keep as it was" : "Use without edits"}
      />
    )}
    {/* Our own checks run instead, as the browser cannot point at a box inside closed More options. */}
    <form className="product-form" noValidate onSubmit={submitForm} ref={formRef}>
      <header className="ui-page-header">
        <div className="ui-page-header-text">
          <button className="ui-back-link" onClick={cancelForm} type="button">
            <span aria-hidden="true">←</span> Products
          </button>
          <h1>{isNew ? "Add product" : "Edit product"}</h1>
          <p className="ui-page-header-description">Boxes marked * are needed.</p>
        </div>
        <button className="ui-button ui-button-primary" disabled={saving} type="submit">
          {saveLabel}
        </button>
      </header>

      {submitError && (
        <p className="product-submit-error" role="alert">
          {submitError}
        </p>
      )}

      <div className="product-form-columns">
      <div className="product-form-column">
      <ProductFormSection title="Product">
        <TextField
          error={errors.name}
          id="product-name"
          label="Name"
          onChange={(value) => updateField("name", value)}
          required
          value={values.name}
        />
        <TextareaField
          hint="Burn time, wax type and what makes it special."
          id="product-description"
          label="Description"
          onChange={(value) => updateField("description", value)}
          value={values.description}
        />
      </ProductFormSection>

      <ProductFormSection title="Photos">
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
          <div className="product-photo-buttons">
          <label className="ui-button product-file-button" htmlFor="product-images">
            <span aria-hidden="true">+</span> Upload photos
          </label>
          <button
            className="ui-button product-library-button"
            disabled={values.images.length >= 10}
            onClick={() => setChoosing(true)}
            type="button"
          >
            Choose from Images
          </button>
          </div>
          <p className="product-field-hint">
            Up to 10 photos. The first one is the main photo. New uploads can be cropped, turned and brightened, and are saved in Images too.
          </p>
          {imageError && (
            <span className="product-field-error" id="product-images-error" role="alert">
              {imageError}
            </span>
          )}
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
                  {index === 0 ? (
                    <strong className="product-main-image">Main photo</strong>
                  ) : (
                    <button
                      aria-label={`Make ${image.name} the main photo`}
                      className="ui-button"
                      onClick={() => makeMain(image)}
                      type="button"
                    >
                      Make main
                    </button>
                  )}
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
                      className="ui-button"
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
                  <label className="product-image-alt">
                    <span>Photo description (optional)</span>
                    <input
                      maxLength={150}
                      onChange={(event) => {
                        const altText = event.target.value;
                        updateField(
                          "images",
                          values.images.map((item) => (item.id === image.id ? { ...item, altText } : item)),
                        );
                      }}
                      placeholder={`Leave empty to use “${values.name.trim() || "the product name"}”`}
                      value={image.altText ?? ""}
                    />
                  </label>
                </li>
              ))}
            </ol>
          )}
        </div>
      </ProductFormSection>

      <ProductFormSection title="Price and stock">
        <TextField
          error={errors.retailPrice}
          id="product-retail-price"
          label="Price (₹)"
          min={0}
          onChange={(value) => updateField("retailPrice", value)}
          required
          step={0.01}
          type="number"
          value={values.retailPrice}
        />
        <TextField
          error={errors.addStock}
          hint={isNew
            ? "With none in stock, it stays hidden from your shop."
            : `${values.stockQuantity} available now. To reduce stock, use the Stock button in the product list.`}
          id="product-add-stock"
          label={isNew ? "How many do you have?" : "Add more stock"}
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
          error={errors.productWeight}
          id="product-weight"
          label="Weight in grams (optional)"
          min={0}
          onChange={(value) => {
            updateField("productWeight", value);
            updateField("productWeightUnit", value.trim() ? "g" : "");
          }}
          step={0.001}
          type="number"
          value={values.productWeight}
        />
        <TextField
          error={errors.sizeLength}
          hint="Length, width and height, in cm. Fill in all three, or leave them empty."
          id="product-size-length"
          label="Size: length in cm (optional)"
          min={0}
          onChange={(value) => updateField("sizeLength", value)}
          step={0.1}
          type="number"
          value={values.sizeLength}
        />
        <TextField
          id="product-size-width"
          label="Size: width in cm (optional)"
          min={0}
          onChange={(value) => updateField("sizeWidth", value)}
          step={0.1}
          type="number"
          value={values.sizeWidth}
        />
        <TextField
          id="product-size-height"
          label="Size: height in cm (optional)"
          min={0}
          onChange={(value) => updateField("sizeHeight", value)}
          step={0.1}
          type="number"
          value={values.sizeHeight}
        />
        <TextField
          error={errors.burnTimeHours}
          hint="Only once you have tested it. Leave empty to hide it."
          id="product-burn-time"
          label="Burn time in hours (optional)"
          min={1}
          onChange={(value) => updateField("burnTimeHours", value)}
          step={1}
          type="number"
          value={values.burnTimeHours}
        />
        <TextareaField
          error={errors.careInstructions}
          hint="Shown on this product's page. Leave empty to hide it."
          id="product-care"
          label="Care instructions (optional)"
          onChange={(value) => updateField("careInstructions", value)}
          value={values.careInstructions}
        />
      </ProductFormSection>

      <details
        className="product-form-section product-more"
        onToggle={(event) => setMoreOpen(event.currentTarget.open)}
        open={moreOpen}
      >
        <summary>More options</summary>
        <div className="product-form-fields">
          <SelectField
            error={errors.unit}
            id="product-unit"
            label="Sold as"
            onChange={(value) =>
              updateField("unit", PRODUCT_UNITS.find((unit) => unit === value) ?? "Piece")
            }
            options={PRODUCT_UNITS.map((unit) => ({ value: unit, label: unit }))}
            value={values.unit}
          />
          <TextField
            error={errors.minimumOrderQuantity}
            id="product-min-order"
            label="Smallest number a customer can buy"
            min={1}
            onChange={(value) => updateField("minimumOrderQuantity", value)}
            step={1}
            type="number"
            value={values.minimumOrderQuantity}
          />
          <TextField
            error={errors.colours}
            hint="Only if this product comes in different colours. Put commas between them. All colours share the same price and stock."
            id="product-colours"
            label="Colours (optional)"
            onChange={(value) => updateField("colours", value)}
            placeholder="Red, White, Gold"
            value={values.colours}
          />
          <TextField
            error={errors.seoTitle}
            hint="The heading Google shows. Leave empty to use the product name."
            id="product-seo-title"
            label="Search title (optional)"
            onChange={(value) => updateField("seoTitle", value)}
            value={values.seoTitle}
          />
          <TextareaField
            error={errors.seoDescription}
            hint="The short text under it in Google, up to 160 characters. Leave empty to use the description."
            id="product-seo-description"
            label="Search description (optional)"
            onChange={(value) => updateField("seoDescription", value)}
            value={values.seoDescription}
          />
        <div className="product-field product-field-wide">
          <div className="product-subsection-heading">
            <div>
              <h3>Bulk prices</h3>
              <p>A lower price when someone buys many.</p>
            </div>
            <button
              className="ui-button"
              onClick={addTier}
              type="button"
            >
              Add bulk price
            </button>
          </div>
          {values.bulkPricingTiers.length === 0 ? (
            <p className="product-inline-empty">No bulk prices added.</p>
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
        </div>
      </details>
      </div>

      <div className="product-form-column">
      <ProductFormSection title="Status">
        <SelectField
          id="product-status"
          label="Show in shop"
          onChange={(value) =>
            updateField(
              "status",
              value === "yes" ? "Active" : initialValues.status === "Archived" ? "Archived" : "Draft",
            )
          }
          options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No, keep it hidden" }]}
          value={values.status === "Active" ? "yes" : "no"}
        />
      </ProductFormSection>

      <ProductFormSection title="Organisation">
        <SelectField
          error={errors.category}
          id="product-category"
          label="Category"
          onChange={(value) => {
            updateField("category", value);
            updateField("extraCategories", values.extraCategories.filter((name) => name !== value));
          }}
          options={[
            { value: "", label: categoryOptions.length ? "Choose a category" : "Add a category first" },
            ...categoryOptions.map((category) => ({ value: category, label: category })),
          ]}
          required
          value={values.category}
        />
        {values.category && categoryOptions.length > 1 && (
          <fieldset className="product-extra-categories">
            <legend>Also show in (optional)</legend>
            {categoryOptions.filter((name) => name !== values.category).map((name) => (
              <label className="product-tag-choice" key={name}>
                <input
                  checked={values.extraCategories.includes(name)}
                  onChange={(event) =>
                    updateField("extraCategories", event.target.checked
                      ? [...values.extraCategories, name]
                      : values.extraCategories.filter((item) => item !== name))}
                  type="checkbox"
                />
                <span>{name}</span>
              </label>
            ))}
            <small>Pick the all-year category above, and tick a seasonal one like Christmas here.</small>
          </fieldset>
        )}
        <ProductMultiSelect
          id="product-fragrance-names"
          label="Fragrance (optional)"
          onChange={(fragranceNames) => updateField("fragranceNames", fragranceNames)}
          options={fragranceOptions}
          placeholder="Choose a fragrance"
          values={values.fragranceNames}
        />
        {Object.entries(PRODUCT_TAGS).map(([id, label]) => {
          const tag = id as ProductTag;
          return (
            <label className="product-tag-choice" key={id}>
              <input
                checked={values.tags.includes(tag)}
                onChange={(event) =>
                  updateField("tags", event.target.checked ? [...values.tags, tag] : values.tags.filter((item) => item !== tag))}
                type="checkbox"
              />
              <span>
                {label}
                <small>Adds a badge and lists it on the gifts page while that season is on.</small>
              </span>
            </label>
          );
        })}
      </ProductFormSection>
      </div>
      </div>

      <SaveBar
        message={saving ? saveLabel : "Unsaved changes"}
        onDiscard={discardChanges}
        onSave={() => formRef.current?.requestSubmit()}
        saveLabel="Save product"
        saving={saving}
        visible={changed || saving}
      />
    </form>
    </>
  );
}
