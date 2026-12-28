import type { PhotoEdit } from "./photo-edit";

export const PRODUCT_STATUSES = [
  "Draft",
  "Active",
  "Out of Stock",
  "Archived",
] as const;

export type ProductStatus = (typeof PRODUCT_STATUSES)[number];
export type EditableProductStatus = Exclude<ProductStatus, "Out of Stock">;
export const PRODUCT_EDITABLE_STATUSES: EditableProductStatus[] = [
  "Draft",
  "Active",
  "Archived",
];

export const PRODUCT_UNITS = [
  "Piece",
  "Set",
  "Box",
  "Pair",
  "Pack",
  "Dozen",
  "Other",
] as const;

export type ProductUnit = (typeof PRODUCT_UNITS)[number];

// Saved on the product; each one matches a season in lib/season.ts.
export const PRODUCT_TAGS = { christmas: "Christmas gift" } as const;
export type ProductTag = keyof typeof PRODUCT_TAGS;

export type ProductImageFile = {
  id: string;
  name: string;
  // What the photo shows, for Google and screen readers. Empty uses the product name.
  altText?: string;
  previewUrl: string;
  // The saved photo in Images; a new upload has a file instead.
  mediaAssetId?: string;
  file?: File;
  // Kept until the product is saved, so an edit can be changed or undone.
  original?: File;
  edit?: PhotoEdit;
};

export type BulkPricingTier = {
  id: string;
  minimumQuantity: string;
  maximumQuantity: string;
  unitPrice: string;
};

export type CustomisationKey =
  | "fragrance"
  | "colour"
  | "personalisedLabels"
  | "packaging"
  | "customQuantities";

export type ProductCustomisation = Record<CustomisationKey, boolean>;

export type ProductFormValues = {
  name: string;
  sku: string;
  description: string;
  category: string;
  extraCategories: string[];
  unit: ProductUnit | "";
  images: ProductImageFile[];
  mainImageId: string;
  retailPrice: string;
  bulkPricingTiers: BulkPricingTier[];
  stockQuantity: string;
  minimumOrderQuantity: string;
  productWeight: string;
  productWeightUnit: string;
  // Optional. Length x width x height in cm, all three or none.
  sizeLength: string;
  sizeWidth: string;
  sizeHeight: string;
  burnTimeHours: string;
  careInstructions: string;
  fragranceNames: string[];
  tags: ProductTag[];
  // As typed, with commas between them.
  colours: string;
  customisation: ProductCustomisation;
  status: EditableProductStatus;
  seoTitle: string;
  seoSlug: string;
  seoDescription: string;
};

export type ProductRecord = Omit<ProductFormValues, "status"> & {
  id: string;
  status: ProductStatus;
};

// Returns why a stock quantity cannot be used, or "" when it can.
export function stockQuantityError(value: string) {
  const quantity = Number(value);
  return value.trim() && Number.isInteger(quantity) && quantity >= 1 && quantity <= 1_000_000
    ? ""
    : "Enter a whole number from 1 to 10,00,000.";
}

export function createEmptyProductForm(): ProductFormValues {
  return {
    name: "",
    sku: "",
    description: "",
    category: "",
    extraCategories: [],
    unit: "Piece",
    images: [],
    mainImageId: "",
    retailPrice: "",
    bulkPricingTiers: [],
    stockQuantity: "0",
    minimumOrderQuantity: "1",
    productWeight: "",
    productWeightUnit: "",
    sizeLength: "",
    sizeWidth: "",
    sizeHeight: "",
    burnTimeHours: "",
    careInstructions: "",
    fragranceNames: [],
    tags: [],
    colours: "",
    customisation: {
      fragrance: false,
      colour: false,
      personalisedLabels: false,
      packaging: false,
      customQuantities: false,
    },
    status: "Active",
    seoTitle: "",
    seoSlug: "",
    seoDescription: "",
  };
}
