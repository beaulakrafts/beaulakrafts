import "server-only";

import type { PoolClient } from "pg";
import {
  AdminAuthorizationError,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import { db } from "@/lib/db";
import {
  BulkPricingConflictError,
  isValidOriginalTierIds,
  syncBulkPricingTiers,
  type ProductInputTier,
} from "@/lib/bulk-pricing";
import {
  deleteProductImageObject,
  getProductImageUrl,
  uploadProductImage,
  ProductMediaError,
  type UploadedProductImage,
} from "@/lib/product-media";
import {
  PRODUCT_EDITABLE_STATUSES,
  PRODUCT_UNITS,
  type CustomisationKey,
  type EditableProductStatus,
  type ProductCustomisation,
  type ProductImageFile,
  type ProductRecord,
  type ProductUnit,
  type ProductStatus,
} from "@/app/admin/products/product-types";

type CatalogProductRow = {
  id: string;
  main_image_id: string | null;
  name: string;
  sku: string;
  description: string | null;
  category: string;
  unit: ProductUnit;
  product_price: string;
  minimum_order_quantity: number;
  product_weight: string | null;
  product_weight_unit: string | null;
  publication_status: "draft" | "published";
  sales_status: "available" | "discontinued";
  seo_title: string | null;
  seo_slug: string | null;
  seo_description: string | null;
  available_quantity: string;
  catalog_status: string;
  fragrance: boolean;
  colour: boolean;
  personalised_labels: boolean;
  packaging: boolean;
  custom_quantities: boolean;
};

type CatalogImageRow = {
  id: string;
  product_id: string;
  media_asset_id: string;
  object_key: string;
  original_filename: string | null;
  alt_text: string | null;
};

type CatalogTierRow = {
  id: string;
  product_id: string;
  minimum_quantity: number;
  maximum_quantity: number | null;
  unit_price: string;
};

type CatalogFragranceRow = {
  product_id: string;
  name: string;
};

type ProductState = {
  publication_status: "draft" | "published";
  sales_status: "available" | "discontinued";
};

type ProductInputImage = {
  id: string;
  name: string;
  file?: File;
};

type ProductInput = {
  name: string;
  sku: string;
  description: string;
  category: string;
  unit: ProductUnit;
  retailPrice: string;
  minimumOrderQuantity: number;
  productWeight: string;
  productWeightUnit: "" | "g" | "kg";
  fragranceNames: string[];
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
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ProductCatalogError";
  }
}

function statusFromCatalog(catalogStatus: string): ProductStatus {
  if (catalogStatus === "draft") return "Draft";
  if (catalogStatus === "discontinued") return "Discontinued";
  if (catalogStatus === "out_of_stock") return "Out of Stock";
  if (catalogStatus === "active") return "Active";
  throw new Error(`Unknown product catalog status: ${catalogStatus}`);
}

export async function getProductManagementData() {
  await requireAdmin();
  await requirePermission("products.view");

  const [productResult, categoryResult, fragranceResult] = await Promise.all([
    db.query<CatalogProductRow>(
      `SELECT p.id, p.name, p.sku, p.description, c.name AS category, p.unit,
              p.main_image_id,
              p.product_price::text, p.minimum_order_quantity,
              p.product_weight::text, p.product_weight_unit,
              p.publication_status, p.sales_status, p.seo_title, p.seo_slug,
              p.seo_description, COALESCE(pa.available_quantity, 0)::text
                AS available_quantity,
              COALESCE(pa.catalog_status, 'draft') AS catalog_status,
              COALESCE(custom.fragrance, false) AS fragrance,
              COALESCE(custom.colour, false) AS colour,
              COALESCE(custom.personalised_labels, false) AS personalised_labels,
              COALESCE(custom.packaging, false) AS packaging,
              COALESCE(custom.custom_quantities, false) AS custom_quantities
       FROM products AS p
       JOIN categories AS c ON c.id = p.category_id
       LEFT JOIN product_availability AS pa ON pa.product_id = p.id
       LEFT JOIN product_customisation_options AS custom ON custom.product_id = p.id
       ORDER BY p.updated_at DESC, p.id`,
    ),
    db.query<{ name: string }>(
      `SELECT name
       FROM categories
       WHERE is_active
       ORDER BY sort_order, lower(name)`,
    ),
    db.query<{ name: string }>(
      `SELECT name
       FROM fragrances
       WHERE is_active
       ORDER BY lower(name)`,
    ),
  ]);

  const productIds = productResult.rows.map((product) => product.id);
  let images: CatalogImageRow[] = [];
  let tiers: CatalogTierRow[] = [];
  let productFragrances: CatalogFragranceRow[] = [];

  if (productIds.length) {
    const [imageResult, tierResult, fragranceLinkResult] = await Promise.all([
      db.query<CatalogImageRow>(
        `SELECT pi.id, pi.product_id, pi.media_asset_id, ma.object_key,
                ma.original_filename, pi.alt_text
         FROM product_images AS pi
         JOIN media_assets AS ma ON ma.id = pi.media_asset_id
         WHERE pi.product_id = ANY($1::uuid[])
         ORDER BY pi.product_id, pi.display_order`,
        [productIds],
      ),
      db.query<CatalogTierRow>(
        `SELECT id, product_id, minimum_quantity, maximum_quantity,
                unit_price::text
         FROM bulk_pricing_tiers
         WHERE product_id = ANY($1::uuid[]) AND is_active
         ORDER BY product_id, minimum_quantity`,
        [productIds],
      ),
      db.query<CatalogFragranceRow>(
        `SELECT pf.product_id, f.name
         FROM product_fragrances AS pf
         JOIN fragrances AS f ON f.id = pf.fragrance_id
         WHERE pf.product_id = ANY($1::uuid[])
         ORDER BY pf.product_id, pf.display_order`,
        [productIds],
      ),
    ]);
    images = imageResult.rows;
    tiers = tierResult.rows;
    productFragrances = fragranceLinkResult.rows;
  }

  const imagesByProduct = new Map<string, ProductImageFile[]>();
  for (const image of images) {
    const productImages = imagesByProduct.get(image.product_id) ?? [];
    productImages.push({
      id: image.id,
      name: image.original_filename ?? image.alt_text ?? "Product image",
      previewUrl: getProductImageUrl(image.object_key),
    });
    imagesByProduct.set(image.product_id, productImages);
  }

  const tiersByProduct = new Map<string, CatalogTierRow[]>();
  for (const tier of tiers) {
    const productTiers = tiersByProduct.get(tier.product_id) ?? [];
    productTiers.push(tier);
    tiersByProduct.set(tier.product_id, productTiers);
  }

  const fragrancesByProduct = new Map<string, string[]>();
  for (const fragrance of productFragrances) {
    const productNames = fragrancesByProduct.get(fragrance.product_id) ?? [];
    productNames.push(fragrance.name);
    fragrancesByProduct.set(fragrance.product_id, productNames);
  }

  const products: ProductRecord[] = productResult.rows.map((product) => ({
    id: product.id,
    name: product.name,
    sku: product.sku,
    description: product.description ?? "",
    category: product.category,
    unit: product.unit,
    images: imagesByProduct.get(product.id) ?? [],
    mainImageId: product.main_image_id ?? "",
    retailPrice: product.product_price,
    bulkPricingTiers: (tiersByProduct.get(product.id) ?? []).map((tier) => ({
      id: tier.id,
      minimumQuantity: String(tier.minimum_quantity),
      maximumQuantity:
        tier.maximum_quantity === null ? "" : String(tier.maximum_quantity),
      unitPrice: tier.unit_price,
    })),
    stockQuantity: product.available_quantity,
    minimumOrderQuantity: String(product.minimum_order_quantity),
    productWeight: product.product_weight ?? "",
    productWeightUnit: (product.product_weight_unit ?? "") as "" | "g" | "kg",
    fragranceNames: fragrancesByProduct.get(product.id) ?? [],
    customisation: {
      fragrance: product.fragrance,
      colour: product.colour,
      personalisedLabels: product.personalised_labels,
      packaging: product.packaging,
      customQuantities: product.custom_quantities,
    },
    status: statusFromCatalog(product.catalog_status),
    seoTitle: product.seo_title ?? "",
    seoSlug: product.seo_slug ?? "",
    seoDescription: product.seo_description ?? "",
  }));

  return {
    products,
    categories: categoryResult.rows.map((category) => category.name),
    fragranceOptions: fragranceResult.rows.map((fragrance) => fragrance.name),
  };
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

function parseProductInput(formData: FormData): ProductInput {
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
  const sku = readString(data, "sku", 100, true);
  const description = readString(data, "description", 10000);
  const category = readString(data, "category", 200, true);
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
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      throw new ProductCatalogError(400, "The product image list is invalid.");
    }
    return {
      id,
      name: readString(image, "name", 255) || "Product image",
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
    unit: unit as ProductUnit,
    retailPrice,
    minimumOrderQuantity,
    productWeight,
    productWeightUnit: weightUnit as "" | "g" | "kg",
    fragranceNames,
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

function statusNeedsPermission(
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
    nextStatus === "Discontinued" &&
    currentState?.sales_status !== "discontinued"
  ) {
    return "products.discontinue";
  }
  return null;
}

function stateForStatus(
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

async function findProductState(productId: string) {
  const result = await db.query<ProductState>(
    `SELECT publication_status, sales_status
     FROM products
     WHERE id = $1`,
    [productId],
  );
  if (result.rowCount !== 1) {
    throw new ProductCatalogError(404, "The product was not found.");
  }
  return result.rows[0];
}

async function persistProduct(
  productId: string | null,
  input: ProductInput,
  adminUserId: string,
  expectedState?: ProductState,
) {
  const categoryResult = await db.query<{ id: string; is_active: boolean }>(
    `SELECT id, is_active
     FROM categories
     WHERE lower(btrim(name)) = lower(btrim($1))`,
    [input.category],
  );
  if (categoryResult.rowCount !== 1) {
    throw new ProductCatalogError(
      422,
      "Choose an existing active category before saving this product.",
    );
  }
  if (!categoryResult.rows[0].is_active) {
    if (!productId) {
      throw new ProductCatalogError(
        422,
        "Choose an existing active category before saving this product.",
      );
    }
    const assignedCategory = await db.query<{ category_id: string }>(
      `SELECT category_id FROM products WHERE id = $1`,
      [productId],
    );
    if (
      assignedCategory.rowCount !== 1 ||
      assignedCategory.rows[0].category_id !== categoryResult.rows[0].id
    ) {
      throw new ProductCatalogError(
        422,
        "Choose an existing active category before saving this product.",
      );
    }
  }

  const fragranceNames = input.fragranceNames.map((name) => name.toLowerCase());
  const fragranceResult = await db.query<{ id: string; name: string }>(
    fragranceNames.length
      ? `SELECT f.id, f.name
         FROM fragrances AS f
         WHERE lower(btrim(f.name)) = ANY($1::text[])
           AND (
             f.is_active
             OR EXISTS (
               SELECT 1
               FROM product_fragrances AS pf
               WHERE pf.fragrance_id = f.id
                 AND pf.product_id = $2
             )
           )`
      : `SELECT id, name FROM fragrances WHERE false`,
    fragranceNames.length ? [fragranceNames, productId] : [],
  );
  const fragranceByName = new Map(
    fragranceResult.rows.map((fragrance) => [
      fragrance.name.trim().toLowerCase(),
      fragrance.id,
    ]),
  );
  const unknownFragrance = input.fragranceNames.find(
    (name) => !fragranceByName.has(name.trim().toLowerCase()),
  );
  if (unknownFragrance) {
    throw new ProductCatalogError(
      422,
      `Fragrance "${unknownFragrance}" is not in the catalogue. Add fragrance records before assigning them to products.`,
    );
  }

  const uploadedImages = new Map<string, UploadedProductImage>();
  const oldObjectsToDelete: { bucketName: string; objectKey: string }[] = [];
  let client: PoolClient | undefined;
  try {
    for (const image of input.images) {
      if (image.file) {
        uploadedImages.set(image.id, await uploadProductImage(image.file));
      } else if (!productId) {
        throw new ProductCatalogError(400, "Upload every image when creating a product.");
      }
    }

    client = await db.connect();
    await client.query("BEGIN");
    await client.query("SET CONSTRAINTS ALL DEFERRED");

    let id = productId;
    let currentState = expectedState;
    if (productId) {
      const locked = await client.query<ProductState>(
        `SELECT publication_status, sales_status
         FROM products
         WHERE id = $1
         FOR UPDATE`,
        [productId],
      );
      if (
        locked.rowCount !== 1 ||
        locked.rows[0].publication_status !== expectedState?.publication_status ||
        locked.rows[0].sales_status !== expectedState?.sales_status
      ) {
        throw new ProductCatalogError(
          409,
          "The product changed while it was being edited. Reload and try again.",
        );
      }
      currentState = locked.rows[0];
    }

    const nextState = stateForStatus(input.status, currentState);
    if (productId) {
      await client.query(
        `UPDATE products
         SET category_id = $2, name = $3, sku = $4, description = $5, unit = $6,
             product_price = $7, minimum_order_quantity = $8,
             product_weight = $9, product_weight_unit = $10,
             publication_status = $11, sales_status = $12,
             seo_title = $13, seo_slug = $14, seo_description = $15,
             updated_by = $16, updated_at = now()
         WHERE id = $1`,
        [
          productId,
          categoryResult.rows[0].id,
          input.name,
          input.sku,
          input.description || null,
          input.unit,
          input.retailPrice,
          input.minimumOrderQuantity,
          input.productWeight || null,
          input.productWeightUnit || null,
          nextState.publication_status,
          nextState.sales_status,
          input.seoTitle || null,
          input.seoSlug || null,
          input.seoDescription || null,
          adminUserId,
        ],
      );
    } else {
      const created = await client.query<{ id: string }>(
        `INSERT INTO products (
           category_id, name, sku, description, unit, product_price,
           minimum_order_quantity, product_weight, product_weight_unit,
           publication_status, sales_status, seo_title, seo_slug,
           seo_description, created_by, updated_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)
         RETURNING id`,
        [
          categoryResult.rows[0].id,
          input.name,
          input.sku,
          input.description || null,
          input.unit,
          input.retailPrice,
          input.minimumOrderQuantity,
          input.productWeight || null,
          input.productWeightUnit || null,
          nextState.publication_status,
          nextState.sales_status,
          input.seoTitle || null,
          input.seoSlug || null,
          input.seoDescription || null,
          adminUserId,
        ],
      );
      id = created.rows[0].id;
    }

    if (!id) throw new Error("The product ID was not created.");

    const existingImages = productId
      ? await client.query<{
          id: string;
          media_asset_id: string;
          bucket_name: string;
          object_key: string;
          original_filename: string | null;
          alt_text: string | null;
        }>(
          `SELECT pi.id, pi.media_asset_id, ma.bucket_name, ma.object_key,
                  ma.original_filename, pi.alt_text
           FROM product_images AS pi
           JOIN media_assets AS ma ON ma.id = pi.media_asset_id
           WHERE pi.product_id = $1`,
          [productId],
        )
      : { rows: [] };
    const existingImagesById = new Map(
      existingImages.rows.map((image) => [image.id, image]),
    );

    if (productId) {
      await client.query(`DELETE FROM product_images WHERE product_id = $1`, [
        productId,
      ]);
    }

    for (const [displayOrder, image] of input.images.entries()) {
      const uploaded = uploadedImages.get(image.id);
      let mediaAssetId: string;
      let altText: string | null;

      if (uploaded) {
        const media = await client.query<{ id: string }>(
          `INSERT INTO media_assets (
             bucket_name, object_key, original_filename, content_type,
             byte_size, checksum_sha256, uploaded_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            uploaded.bucketName,
            uploaded.objectKey,
            uploaded.originalFilename,
            uploaded.contentType,
            uploaded.byteSize,
            uploaded.checksumSha256,
            adminUserId,
          ],
        );
        mediaAssetId = media.rows[0].id;
        altText = uploaded.originalFilename;
      } else {
        const existing = existingImagesById.get(image.id);
        if (!existing) {
          throw new ProductCatalogError(400, "An existing product image is invalid.");
        }
        mediaAssetId = existing.media_asset_id;
        altText = existing.alt_text;
      }

      await client.query(
        `INSERT INTO product_images (
           id, product_id, media_asset_id, alt_text, display_order
         )
         VALUES ($1, $2, $3, $4, $5)`,
        [image.id, id, mediaAssetId, altText, displayOrder],
      );
    }

    const oldAssetIds = Array.from(
      new Set(existingImages.rows.map((image) => image.media_asset_id)),
    );
    if (oldAssetIds.length) {
      const orphanedAssets = await client.query<{
        bucket_name: string;
        object_key: string;
      }>(
        `DELETE FROM media_assets AS asset
         WHERE asset.id = ANY($1::uuid[])
           AND NOT EXISTS (
             SELECT 1 FROM product_images AS image
             WHERE image.media_asset_id = asset.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM website_content_media AS content_media
             WHERE content_media.media_asset_id = asset.id
           )
         RETURNING asset.bucket_name, asset.object_key`,
        [oldAssetIds],
      );
      oldObjectsToDelete.push(
        ...orphanedAssets.rows.map((asset) => ({
          bucketName: asset.bucket_name,
          objectKey: asset.object_key,
        })),
      );
    }

    await client.query(
      `UPDATE products SET main_image_id = $2, updated_by = $3, updated_at = now()
       WHERE id = $1`,
      [id, input.mainImageId || null, adminUserId],
    );

    await syncBulkPricingTiers(
      client,
      id,
      input.originalBulkPricingTierIds,
      input.bulkPricingTiers,
    );

    await client.query(`DELETE FROM product_fragrances WHERE product_id = $1`, [
      id,
    ]);
    for (const [displayOrder, name] of input.fragranceNames.entries()) {
      const fragranceId = fragranceByName.get(name.trim().toLowerCase());
      if (!fragranceId) {
        throw new ProductCatalogError(
          422,
          `Fragrance "${name}" is not in the catalogue. Add fragrance records before assigning them to products.`,
        );
      }
      await client.query(
        `INSERT INTO product_fragrances (product_id, fragrance_id, display_order)
         VALUES ($1, $2, $3)`,
        [id, fragranceId, displayOrder],
      );
    }

    await client.query(
      `INSERT INTO product_customisation_options (
         product_id, fragrance, colour, personalised_labels, packaging,
         custom_quantities, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (product_id)
       DO UPDATE SET fragrance = EXCLUDED.fragrance,
                     colour = EXCLUDED.colour,
                     personalised_labels = EXCLUDED.personalised_labels,
                     packaging = EXCLUDED.packaging,
                     custom_quantities = EXCLUDED.custom_quantities,
                     updated_at = now()`,
      [
        id,
        input.customisation.fragrance,
        input.customisation.colour,
        input.customisation.personalisedLabels,
        input.customisation.packaging,
        input.customisation.customQuantities,
      ],
    );

    await client.query("COMMIT");
    client.release();
    client = undefined;
    for (const oldObject of oldObjectsToDelete) {
      try {
        await deleteProductImageObject(
          oldObject.objectKey,
          oldObject.bucketName,
        );
      } catch (cleanupError) {
        console.error(
          "R2 cleanup failed after the product transaction committed; retry this object cleanup.",
          {
            bucketName: oldObject.bucketName,
            objectKey: oldObject.objectKey,
            error: cleanupError,
          },
        );
      }
    }
    return { id };
  } catch (error) {
    if (client) {
      const failedClient = client;
      client = undefined;
      try {
        await failedClient.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Product transaction rollback failed.", rollbackError);
      } finally {
        failedClient.release();
      }
    }
    for (const uploaded of uploadedImages.values()) {
      try {
        await deleteProductImageObject(uploaded.objectKey, uploaded.bucketName);
      } catch (cleanupError) {
        console.error(
          "Failed to remove an orphaned product image after a database rollback.",
          {
            bucketName: uploaded.bucketName,
            objectKey: uploaded.objectKey,
            error: cleanupError,
          },
        );
      }
    }
    throw error;
  } finally {
    client?.release();
  }
}

function requestError(error: unknown) {
  if (error instanceof AdminAuthorizationError) {
    return new ProductCatalogError(error.status, error.message);
  }
  return error;
}

export async function createAdminProduct(request: Request) {
  const { adminUserId } = await requireAdmin();
  await requirePermission("products.create");
  const input = parseProductInput(await request.formData());
  const permission = statusNeedsPermission(input.status);
  if (permission) await requirePermission(permission);
  return persistProduct(null, input, adminUserId);
}

export async function updateAdminProduct(
  productId: string,
  request: Request,
) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      productId,
    )
  ) {
    throw new ProductCatalogError(404, "The product was not found.");
  }
  const { adminUserId } = await requireAdmin();
  await requirePermission("products.update");
  const input = parseProductInput(await request.formData());
  const currentState = await findProductState(productId);
  const permission = statusNeedsPermission(input.status, currentState);
  if (permission) await requirePermission(permission);
  return persistProduct(productId, input, adminUserId, currentState);
}

export function getProductApiError(error: unknown) {
  const normalizedError = requestError(error);
  if (normalizedError instanceof BulkPricingConflictError) {
    return { status: 409, message: normalizedError.message };
  }
  if (normalizedError instanceof ProductCatalogError) {
    return { status: normalizedError.status, message: normalizedError.message };
  }
  if (normalizedError instanceof ProductMediaError) {
    return {
      status: normalizedError.status,
      message: normalizedError.message,
    };
  }

  const databaseError =
    normalizedError && typeof normalizedError === "object"
      ? (normalizedError as { code?: string; constraint?: string })
      : {};
  if (databaseError.code === "42501") {
    return {
      status: 503,
      message:
        "The application database role does not have permission to save catalogue data.",
    };
  }
  if (databaseError.code === "23505") {
    const message =
      databaseError.constraint === "products_sku_ci_uq"
        ? "This SKU is already in use."
        : databaseError.constraint === "products_seo_slug_ci_uq"
          ? "This URL slug is already in use."
          : databaseError.constraint === "fragrances_name_ci_uq"
            ? "A fragrance with that name already exists."
            : "A product value conflicts with an existing catalogue record.";
    return { status: 409, message };
  }
  if (databaseError.code === "23514" || databaseError.code === "23P01") {
    return {
      status: 400,
      message: "One or more product values do not meet the database constraints.",
    };
  }
  if (databaseError.code === "23503") {
    return {
      status: 409,
      message: "A selected category or image is no longer available. Reload and try again.",
    };
  }
  if (databaseError.code === "22003") {
    return {
      status: 400,
      message: "One or more product values exceed the supported database range.",
    };
  }

  console.error("Product catalogue request failed.", normalizedError);
  return {
    status: 500,
    message: "The product could not be saved. Please try again.",
  };
}
