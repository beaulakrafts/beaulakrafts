import type { PhotoEdit } from "./photo-edit";

export const PRODUCT_STATUSES = [
  "Draft",
  "Active",
  "Out of Stock",
  "Discontinued",
] as const;

export type ProductStatus = (typeof PRODUCT_STATUSES)[number];
export type EditableProductStatus = Exclude<ProductStatus, "Out of Stock">;
export const PRODUCT_EDITABLE_STATUSES: EditableProductStatus[] = [
  "Draft",
  "Active",
  "Discontinued",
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

export const PRODUCT_WEIGHT_UNITS = [
  { value: "g", label: "Grams (g)" },
  { value: "kg", label: "Kilograms (kg)" },
] as const;

export type ProductImageFile = {
  id: string;
  name: string;
  previewUrl: string;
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
  unit: ProductUnit | "";
  images: ProductImageFile[];
  mainImageId: string;
  retailPrice: string;
  bulkPricingTiers: BulkPricingTier[];
  stockQuantity: string;
  minimumOrderQuantity: string;
  productWeight: string;
  productWeightUnit: string;
  fragranceNames: string[];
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
    unit: "",
    images: [],
    mainImageId: "",
    retailPrice: "",
    bulkPricingTiers: [],
    stockQuantity: "0",
    minimumOrderQuantity: "",
    productWeight: "",
    productWeightUnit: "",
    fragranceNames: [],
    customisation: {
      fragrance: false,
      colour: false,
      personalisedLabels: false,
      packaging: false,
      customQuantities: false,
    },
    status: "Draft",
    seoTitle: "",
    seoSlug: "",
    seoDescription: "",
  };
}
