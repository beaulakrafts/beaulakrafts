import "server-only";

import type { PoolClient } from "pg";
import {
  AdminAuthorizationError,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import { db } from "@/lib/db";
import {
  readProductIds,
  removeProduct,
  saveProductOrder,
  setProductArchived,
  setProductsActive,
} from "@/lib/product-removal";
import { freeWebAddress, nextProductCode } from "@/lib/product-identifiers";
import {
  ProductCatalogError,
  parseProductInput,
  stateForStatus,
  statusNeedsPermission,
  type ProductInput,
  type ProductState,
} from "@/lib/product-input";
import {
  BulkPricingConflictError,
  syncBulkPricingTiers,
} from "@/lib/bulk-pricing";
import {
  deletePhotoFiles,
  getProductImageUrl,
  uploadProductImage,
  ProductMediaError,
  type UploadedProductImage,
} from "@/lib/product-media";
import { PROTECTION_VERSION } from "@/lib/photo-config";
import { photoDescription } from "@/lib/seo";
import {
  type ProductImageFile,
  type ProductRecord,
  type ProductStatus,
  type ProductTag,
  type ProductUnit,
} from "@/app/admin/products/product-types";

type CatalogProductRow = {
  id: string;
  main_image_id: string | null;
  name: string;
  sku: string;
  description: string | null;
  tags: ProductTag[];
  colours: string[];
  category: string;
  extra_categories: string[];
  unit: ProductUnit;
  product_price: string;
  minimum_order_quantity: number;
  product_weight: string | null;
  product_weight_unit: string | null;
  length: string | null;
  width: string | null;
  height: string | null;
  burn_time_hours: number | null;
  care_instructions: string | null;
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

export { ProductCatalogError };

function statusFromCatalog(catalogStatus: string): ProductStatus {
  if (catalogStatus === "draft") return "Draft";
  if (catalogStatus === "discontinued") return "Archived";
  if (catalogStatus === "out_of_stock") return "Out of Stock";
  if (catalogStatus === "active") return "Active";
  throw new Error(`Unknown product catalog status: ${catalogStatus}`);
}

export async function getProductManagementData() {
  await requireAdmin();
  await requirePermission("products.view");

  const [productResult, categoryResult, fragranceResult] = await Promise.all([
    db.query<CatalogProductRow>(
      `SELECT p.id, p.name, p.sku, p.description, p.tags, p.colours, c.name AS category, p.unit,
              ARRAY(
                SELECT other.name
                FROM product_extra_categories AS extra
                JOIN categories AS other ON other.id = extra.category_id
                WHERE extra.product_id = p.id
                ORDER BY other.sort_order, lower(other.name)
              ) AS extra_categories,
              p.main_image_id,
              p.product_price::text, p.minimum_order_quantity,
              p.product_weight::text, p.product_weight_unit,
              p.length::text, p.width::text, p.height::text,
              p.burn_time_hours, p.care_instructions,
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
       WHERE p.removed_at IS NULL
       ORDER BY p.sort_order, p.created_at DESC, lower(p.name), p.id`,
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
      mediaAssetId: image.media_asset_id,
      name: image.original_filename ?? image.alt_text ?? "Product image",
      altText: photoDescription(image.alt_text),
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
    extraCategories: product.extra_categories,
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
    sizeLength: product.length ?? "",
    sizeWidth: product.width ?? "",
    sizeHeight: product.height ?? "",
    burnTimeHours: product.burn_time_hours === null ? "" : String(product.burn_time_hours),
    careInstructions: product.care_instructions ?? "",
    fragranceNames: fragrancesByProduct.get(product.id) ?? [],
    tags: product.tags,
    colours: product.colours.join(", "),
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

async function findProductState(productId: string) {
  const result = await db.query<ProductState>(
    `SELECT publication_status, sales_status
     FROM products
     WHERE id = $1 AND removed_at IS NULL`,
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

  const extraNames = input.extraCategories.map((name) => name.toLowerCase());
  const extraResult = await db.query<{ id: string }>(
    `SELECT c.id
     FROM categories AS c
     WHERE lower(btrim(c.name)) = ANY($1::text[])
       AND (c.is_active OR EXISTS (
         SELECT 1 FROM product_extra_categories AS extra
         WHERE extra.category_id = c.id AND extra.product_id = $2
       ))`,
    [extraNames, productId],
  );
  if (extraResult.rows.length !== new Set(extraNames).size) {
    throw new ProductCatalogError(
      422,
      "One of the extra categories is no longer available. Reload the page and try again.",
    );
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
  let client: PoolClient | undefined;
  try {
    for (const image of input.images) {
      if (image.file) {
        uploadedImages.set(image.id, await uploadProductImage(image.file));
      } else if (!productId && !image.mediaAssetId) {
        throw new ProductCatalogError(400, "Choose or upload every photo again.");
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
         WHERE id = $1 AND removed_at IS NULL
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
    const sku = input.sku || (await nextProductCode(client));
    // Kept once made, so renaming a product never breaks its links.
    const slug = input.seoSlug || (await freeWebAddress(client, input.name, productId));
    if (productId) {
      await client.query(
        `UPDATE products
         SET category_id = $2, name = $3, sku = $4, description = $5, unit = $6,
             product_price = $7, minimum_order_quantity = $8,
             product_weight = $9, product_weight_unit = $10,
             publication_status = $11, sales_status = $12,
             seo_title = $13, seo_slug = $14, seo_description = $15,
             updated_by = $16, updated_at = now(),
             length = $17, width = $18, height = $19, dimension_unit = $20,
             burn_time_hours = $21, care_instructions = $22
         WHERE id = $1`,
        [
          productId,
          categoryResult.rows[0].id,
          input.name,
          sku,
          input.description || null,
          input.unit,
          input.retailPrice,
          input.minimumOrderQuantity,
          input.productWeight || null,
          input.productWeightUnit || null,
          nextState.publication_status,
          nextState.sales_status,
          input.seoTitle || null,
          slug,
          input.seoDescription || null,
          adminUserId,
          input.sizeLength || null,
          input.sizeWidth || null,
          input.sizeHeight || null,
          input.sizeLength ? "cm" : null,
          input.burnTimeHours ? Number(input.burnTimeHours) : null,
          input.careInstructions || null,
        ],
      );
    } else {
      const created = await client.query<{ id: string }>(
        `INSERT INTO products (
           category_id, name, sku, description, unit, product_price,
           minimum_order_quantity, product_weight, product_weight_unit,
           publication_status, sales_status, seo_title, seo_slug,
           seo_description, created_by, updated_by,
           length, width, height, dimension_unit, burn_time_hours, care_instructions
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15,
                 $16, $17, $18, $19, $20, $21)
         RETURNING id`,
        [
          categoryResult.rows[0].id,
          input.name,
          sku,
          input.description || null,
          input.unit,
          input.retailPrice,
          input.minimumOrderQuantity,
          input.productWeight || null,
          input.productWeightUnit || null,
          nextState.publication_status,
          nextState.sales_status,
          input.seoTitle || null,
          slug,
          input.seoDescription || null,
          adminUserId,
          input.sizeLength || null,
          input.sizeWidth || null,
          input.sizeHeight || null,
          input.sizeLength ? "cm" : null,
          input.burnTimeHours ? Number(input.burnTimeHours) : null,
          input.careInstructions || null,
        ],
      );
      id = created.rows[0].id;
    }

    if (!id) throw new Error("The product ID was not created.");

    const existingImages = productId
      ? await client.query<{
          id: string;
          media_asset_id: string;
          alt_text: string | null;
        }>(
          `SELECT id, media_asset_id, alt_text
           FROM product_images
           WHERE product_id = $1`,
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
             byte_size, checksum_sha256, uploaded_by,
             original_object_key, protection_version
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [
            uploaded.bucketName,
            uploaded.objectKey,
            uploaded.originalFilename,
            uploaded.contentType,
            uploaded.byteSize,
            uploaded.checksumSha256,
            adminUserId,
            uploaded.originalObjectKey,
            PROTECTION_VERSION,
          ],
        );
        mediaAssetId = media.rows[0].id;
        altText = image.altText || null;
      } else {
        const existing = existingImagesById.get(image.id);
        if (existing) {
          mediaAssetId = existing.media_asset_id;
          altText = image.altText === undefined ? existing.alt_text : image.altText || null;
        } else {
          const saved = await client.query<{ original_filename: string | null }>(
            `SELECT original_filename FROM media_assets WHERE id = $1`,
            [image.mediaAssetId ?? null],
          );
          if (!image.mediaAssetId || saved.rows.length !== 1) {
            throw new ProductCatalogError(
              409,
              "One of the chosen photos was deleted. Remove it and choose another.",
            );
          }
          mediaAssetId = image.mediaAssetId;
          altText = image.altText || null;
        }
      }

      await client.query(
        `INSERT INTO product_images (
           id, product_id, media_asset_id, alt_text, display_order
         )
         VALUES ($1, $2, $3, $4, $5)`,
        [image.id, id, mediaAssetId, altText, displayOrder],
      );
    }

    // Photos taken off a product stay in Images, where they can be deleted.
    await client.query(
      `UPDATE products SET main_image_id = $2, updated_by = $3, tags = $4, colours = $5, updated_at = now()
       WHERE id = $1`,
      [id, input.mainImageId || null, adminUserId, input.tags, input.colours],
    );

    await client.query("DELETE FROM product_extra_categories WHERE product_id = $1", [id]);
    await client.query(
      `INSERT INTO product_extra_categories (product_id, category_id)
       SELECT $1, unnest($2::uuid[])`,
      [id, extraResult.rows.map((category) => category.id)],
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
        await deletePhotoFiles(uploaded.bucketName, [
          uploaded.objectKey,
          uploaded.originalObjectKey,
        ]);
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

export async function removeAdminProduct(productId: string) {
  const { adminUserId } = await requireAdmin();
  await requirePermission("products.discontinue");
  return removeProduct(db, productId, adminUserId);
}

export async function archiveAdminProduct(productId: string, body: unknown) {
  const { adminUserId } = await requireAdmin();
  const archived = (body as { archived?: unknown } | null)?.archived;
  if (typeof archived !== "boolean") {
    throw new ProductCatalogError(400, "Choose whether to archive or restore the product.");
  }
  // Restoring can put a product back on sale, so it needs the same right as publishing one.
  await requirePermission(archived ? "products.discontinue" : "products.publish");
  return setProductArchived(db, productId, adminUserId, archived);
}

export async function changeAdminProductsStatus(body: unknown) {
  const { adminUserId } = await requireAdmin();
  const active = (body as { active?: unknown } | null)?.active;
  if (typeof active !== "boolean") {
    throw new ProductCatalogError(400, "Choose whether to make the products active or archive them.");
  }
  await requirePermission(active ? "products.publish" : "products.discontinue");
  return setProductsActive(db, readProductIds(body), adminUserId, active);
}

export async function orderAdminProducts(body: unknown) {
  await requireAdmin();
  await requirePermission("products.update");
  return saveProductOrder(db, readProductIds(body));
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
