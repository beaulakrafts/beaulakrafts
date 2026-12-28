import {
  isValidOriginalTierIds,
  type ProductInputTier,
} from "./bulk-pricing.ts";
import { readColours } from "./colours.ts";
import {
  PRODUCT_EDITABLE_STATUSES,
  PRODUCT_TAGS,
  PRODUCT_UNITS,
  type CustomisationKey,
  type EditableProductStatus,
  type ProductCustomisation,
  type ProductTag,
  type ProductUnit,
} from "../app/admin/products/product-types.ts";

export type ProductState = {
  publication_status: "draft" | "published";
  sales_status: "available" | "discontinued";
};

export type ProductInputImage = {
  id: string;
  name: string;
  // What the photo shows, for search engines and screen readers. Empty uses the product name.
  altText?: string;
  mediaAssetId?: string;
  file?: File;
};

export type ProductInput = {
  name: string;
  sku: string;
  description: string;
  category: string;
  extraCategories: string[];
  unit: ProductUnit;
  retailPrice: string;
  minimumOrderQuantity: number;
  productWeight: string;
  productWeightUnit: "" | "g" | "kg";
  // Optional. Size is length x width x height in cm, all three or none.
  sizeLength: string;
  sizeWidth: string;
  sizeHeight: string;
  burnTimeHours: string;
  careInstructions: string;
  fragranceNames: string[];
  tags: ProductTag[];
  colours: string[];
  customisation: ProductCustomisation;
  status: EditableProductStatus;
  seoTitle: string;
  seoSlug: string;
  seoDescription: string;
  images: ProductInputImage[];
  mainImageId: string;
  bulkPricingTiers: ProductInputTier[];
  originalBulkPricingTierIds: string[];
};

export class ProductCatalogError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "ProductCatalogError";
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ProductCatalogError(400, "The product form data is invalid.");
  }
  return value as Record<string, unknown>;
}

function readString(
  record: Record<string, unknown>,
  key: string,
  maxLength: number,
  required = false,
) {
  const value = record[key];
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > maxLength) {
    throw new ProductCatalogError(400, `The ${key} field is invalid.`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    throw new ProductCatalogError(400, `Enter a value for ${key}.`);
  }
  return trimmed;
}

function readDecimal(
  value: string,
  label: string,
  maximumDecimals: number,
  required: boolean,
  maximum: number,
) {
  if (!value && !required) return "";
  const decimalPattern = new RegExp(`^\\d+(?:\\.\\d{1,${maximumDecimals}})?$`);
  if (
    !decimalPattern.test(value) ||
    !Number.isFinite(Number(value)) ||
    Number(value) > maximum
  ) {
    throw new ProductCatalogError(400, `Enter a valid ${label}.`);
  }
  return value;
}

function readBooleanRecord(value: unknown): ProductCustomisation {
  const record = asRecord(value);
  const keys: CustomisationKey[] = [
    "fragrance",
    "colour",
    "personalisedLabels",
    "packaging",
    "customQuantities",
  ];
  const options = {} as ProductCustomisation;
  for (const key of keys) {
    if (typeof record[key] !== "boolean") {
      throw new ProductCatalogError(400, "Product customisation options are invalid.");
    }
    options[key] = record[key];
  }
  return options;
}

export function parseProductInput(formData: FormData): ProductInput {
  const rawProduct = formData.get("product");
  if (typeof rawProduct !== "string") {
    throw new ProductCatalogError(400, "Product form data is missing.");
  }

  let data: Record<string, unknown>;
  try {
    data = asRecord(JSON.parse(rawProduct) as unknown);
  } catch (error) {
    if (error instanceof ProductCatalogError) throw error;
    throw new ProductCatalogError(400, "The product form data is invalid.");
  }

  const name = readString(data, "name", 200, true);
  const sku = readString(data, "sku", 100);
  const description = readString(data, "description", 10000);
  const category = readString(data, "category", 200, true);
  const rawExtras = data.extraCategories ?? [];
  if (
    !Array.isArray(rawExtras) || rawExtras.length > 20 ||
    !rawExtras.every((item) => typeof item === "string" && item.trim() && item.length <= 200)
  ) {
    throw new ProductCatalogError(400, "The extra categories are invalid.");
  }
  // The main category is never listed twice.
  const extraCategories = [...new Set(rawExtras.map((item: string) => item.trim()))]
    .filter((item) => item.toLowerCase() !== category.toLowerCase());
  const unit = readString(data, "unit", 20, true);
  if (!PRODUCT_UNITS.includes(unit as ProductUnit)) {
    throw new ProductCatalogError(400, "Choose a valid product unit.");
  }

  const retailPrice = readDecimal(
    readString(data, "retailPrice", 32, true),
    "product price",
    2,
    true,
    9_999_999_999.99,
  );
  const minimumOrderQuantityText =
    readString(data, "minimumOrderQuantity", 16) || "1";
  const minimumOrderQuantity = Number(minimumOrderQuantityText);
  if (
    !/^[1-9]\d*$/.test(minimumOrderQuantityText) ||
    !Number.isSafeInteger(minimumOrderQuantity) ||
    minimumOrderQuantity > 2_147_483_647
  ) {
    throw new ProductCatalogError(400, "Minimum order quantity must be a positive whole number.");
  }

  const productWeight = readDecimal(
    readString(data, "productWeight", 32),
    "product weight",
    3,
    false,
    9_999_999.999,
  );
  if (productWeight && Number(productWeight) <= 0) {
    throw new ProductCatalogError(400, "Product weight must be greater than 0.");
  }
  const weightUnit = readString(data, "productWeightUnit", 2);
  if (
    (productWeight && weightUnit !== "g" && weightUnit !== "kg") ||
    (!productWeight && weightUnit)
  ) {
    throw new ProductCatalogError(400, "Choose a valid unit for the product weight.");
  }

  const size = (["sizeLength", "sizeWidth", "sizeHeight"] as const).map((key) => {
    const value = readDecimal(readString(data, key, 16), "size", 2, false, 99_999_999.99);
    if (value && Number(value) <= 0) throw new ProductCatalogError(400, "Size must be greater than 0.");
    return value;
  });
  if (size.some(Boolean) && !size.every(Boolean)) {
    throw new ProductCatalogError(400, "Enter the length, width and height, or leave all three empty.");
  }
  const burnTimeHours = readString(data, "burnTimeHours", 8);
  if (burnTimeHours && (!/^[1-9]\d*$/.test(burnTimeHours) || Number(burnTimeHours) > 500)) {
    throw new ProductCatalogError(400, "Burn time must be a whole number of hours from 1 to 500.");
  }
  const careInstructions = readString(data, "careInstructions", 1000);

  const status = readString(data, "status", 24, true);
  if (!PRODUCT_EDITABLE_STATUSES.includes(status as EditableProductStatus)) {
    throw new ProductCatalogError(400, "Choose a valid product status.");
  }
  const seoSlug = readString(data, "seoSlug", 200);
  if (seoSlug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(seoSlug)) {
    throw new ProductCatalogError(400, "The URL slug must use lowercase letters, numbers and hyphens.");
  }

  const rawImages = data.images;
  if (!Array.isArray(rawImages) || rawImages.length > 10) {
    throw new ProductCatalogError(400, "A product can have up to 10 images.");
  }
  const images: ProductInputImage[] = rawImages.map((rawImage) => {
    const image = asRecord(rawImage);
    const id = readString(image, "id", 36, true);
    const mediaAssetId = readString(image, "mediaAssetId", 36);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuid.test(id) || (mediaAssetId && !uuid.test(mediaAssetId))) {
      throw new ProductCatalogError(400, "The product image list is invalid.");
    }
    // Left out means "keep what is saved"; an empty box means "no description".
    const altText = image.altText === undefined ? undefined : readString(image, "altText", 150);
    return {
      id,
      name: readString(image, "name", 255) || "Product image",
      ...(altText !== undefined ? { altText } : {}),
      ...(mediaAssetId ? { mediaAssetId } : {}),
    };
  });
  if (new Set(images.map((image) => image.id)).size !== images.length) {
    throw new ProductCatalogError(400, "The product image list contains duplicates.");
  }
  const mainImageId = readString(data, "mainImageId", 36);
  if (
    (images.length && !images.some((image) => image.id === mainImageId)) ||
    (!images.length && mainImageId)
  ) {
    throw new ProductCatalogError(400, "Choose a main image from the product gallery.");
  }
  for (const image of images) {
    const uploadedFile = formData.get(`image:${image.id}`);
    if (uploadedFile !== null) {
      if (typeof uploadedFile === "string") {
        throw new ProductCatalogError(400, "The uploaded product image is invalid.");
      }
      image.file = uploadedFile;
    }
  }

  const rawFragrances = data.fragranceNames;
  if (!Array.isArray(rawFragrances) || rawFragrances.length > 20) {
    throw new ProductCatalogError(400, "A product can have up to 20 fragrance names.");
  }
  const fragranceNames = rawFragrances.map((rawName) => {
    if (typeof rawName !== "string" || rawName.trim().length > 100) {
      throw new ProductCatalogError(400, "A fragrance name is invalid.");
    }
    const trimmed = rawName.trim();
    if (!trimmed) {
      throw new ProductCatalogError(400, "Fragrance names cannot be empty.");
    }
    return trimmed;
  });
  if (
    new Set(fragranceNames.map((name) => name.toLowerCase())).size !==
    fragranceNames.length
  ) {
    throw new ProductCatalogError(400, "Fragrance names must be unique.");
  }

  const rawTags = data.tags ?? [];
  if (!Array.isArray(rawTags) || !rawTags.every((tag) => typeof tag === "string" && Object.hasOwn(PRODUCT_TAGS, tag))) {
    throw new ProductCatalogError(400, "The product tags are invalid.");
  }
  const tags = [...new Set(rawTags as ProductTag[])];

  const { colours, error: colourError } = readColours(readString(data, "colours", 500));
  if (colourError) throw new ProductCatalogError(400, colourError);

  const rawOriginalTierIds = data.originalBulkPricingTierIds;
  if (!isValidOriginalTierIds(rawOriginalTierIds)) {
    throw new ProductCatalogError(400, "The original bulk pricing tiers are invalid. Reload the page and try again.");
  }
  const originalBulkPricingTierIds = rawOriginalTierIds.map((id) => id.toLowerCase());

  const rawTiers = data.bulkPricingTiers;
  if (!Array.isArray(rawTiers) || rawTiers.length > 20) {
    throw new ProductCatalogError(400, "A product can have up to 20 bulk pricing tiers.");
  }
  const bulkPricingTiers = rawTiers.map((rawTier) => {
    const tier = asRecord(rawTier);
    const minimumText = readString(tier, "minimumQuantity", 16, true);
    const maximumText = readString(tier, "maximumQuantity", 16);
    const unitPrice = readDecimal(
      readString(tier, "unitPrice", 32, true),
      "bulk tier price",
      2,
      true,
      9_999_999_999.99,
    );
    const minimumQuantity = Number(minimumText);
    const maximumQuantity = maximumText ? Number(maximumText) : null;
    if (
      !/^[1-9]\d*$/.test(minimumText) ||
      !Number.isSafeInteger(minimumQuantity) ||
      minimumQuantity > 2_147_483_647 ||
      (maximumText &&
        (!/^[1-9]\d*$/.test(maximumText) ||
          !Number.isSafeInteger(maximumQuantity) ||
          maximumQuantity! > 2_147_483_647)) ||
      (maximumQuantity !== null && maximumQuantity < minimumQuantity)
    ) {
      throw new ProductCatalogError(400, "Bulk pricing quantities must be valid whole numbers.");
    }
    if (
      maximumQuantity !== null &&
      maximumQuantity < minimumOrderQuantity
    ) {
      throw new ProductCatalogError(
        400,
        "Each finite bulk tier must include the minimum order quantity.",
      );
    }
    return { minimumQuantity, maximumQuantity, unitPrice };
  });
  for (let first = 0; first < bulkPricingTiers.length; first += 1) {
    for (let second = first + 1; second < bulkPricingTiers.length; second += 1) {
      const left = bulkPricingTiers[first];
      const right = bulkPricingTiers[second];
      const leftMaximum = left.maximumQuantity ?? Number.POSITIVE_INFINITY;
      const rightMaximum = right.maximumQuantity ?? Number.POSITIVE_INFINITY;
      if (left.minimumQuantity <= rightMaximum && right.minimumQuantity <= leftMaximum) {
        throw new ProductCatalogError(400, "Bulk pricing quantity ranges cannot overlap.");
      }
    }
  }

  return {
    name,
    sku,
    description,
    category,
    extraCategories,
    unit: unit as ProductUnit,
    retailPrice,
    minimumOrderQuantity,
    productWeight,
    productWeightUnit: weightUnit as "" | "g" | "kg",
    sizeLength: size[0],
    sizeWidth: size[1],
    sizeHeight: size[2],
    burnTimeHours,
    careInstructions,
    fragranceNames,
    tags,
    colours,
    customisation: readBooleanRecord(data.customisation),
    status: status as EditableProductStatus,
    seoTitle: readString(data, "seoTitle", 200),
    seoSlug,
    seoDescription: readString(data, "seoDescription", 5000),
    images,
    mainImageId,
    bulkPricingTiers,
    originalBulkPricingTierIds,
  };
}

export function statusNeedsPermission(
  nextStatus: EditableProductStatus,
  currentState?: ProductState,
) {
  if (nextStatus === "Active") {
    return (
      !currentState ||
      currentState.publication_status !== "published" ||
      currentState.sales_status !== "available"
    )
      ? "products.publish"
      : null;
  }
  if (
    nextStatus === "Archived" &&
    currentState?.sales_status !== "discontinued"
  ) {
    return "products.discontinue";
  }
  return null;
}

export function stateForStatus(
  status: EditableProductStatus,
  currentState?: ProductState,
): ProductState {
  if (status === "Draft") {
    return { publication_status: "draft", sales_status: "available" };
  }
  if (status === "Active") {
    return { publication_status: "published", sales_status: "available" };
  }
  return {
    publication_status: currentState?.publication_status ?? "draft",
    sales_status: "discontinued",
  };
}
