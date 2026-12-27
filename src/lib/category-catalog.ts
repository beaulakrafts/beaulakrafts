import "server-only";

import { revalidatePath } from "next/cache";
import {
  AdminAuthorizationError,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import {
  CategoryValidationError,
  parseCategoryInput,
} from "@/lib/category-validation";
import { deleteCategoryRecord } from "@/lib/category-core";
import { db } from "@/lib/db";
import { getProductImageUrl } from "@/lib/product-media";
import { listedInCategory } from "@/lib/public-product-filter";

export type CategoryRecord = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
  coverImageId: string | null;
  coverUrl: string | null;
  careTips: string | null;
};

export class CategoryCatalogError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "CategoryCatalogError";
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateId(id: string) {
  if (!UUID_PATTERN.test(id)) {
    throw new CategoryCatalogError(404, "The category was not found.");
  }
}

function revalidateStorefront() {
  revalidatePath("/", "layout");
}

export async function getCategoryManagementData(): Promise<CategoryRecord[]> {
  await requireAdmin();
  await requirePermission("categories.view");

  const result = await db.query<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
    sort_order: number;
    is_active: boolean;
    product_count: string;
    cover_media_id: string | null;
    cover_key: string | null;
    care_tips: string | null;
  }>(
    `SELECT c.id, c.name, c.slug, c.description, c.sort_order, c.is_active,
            COUNT(p.id)::text AS product_count,
            c.cover_media_id, cover.object_key AS cover_key, c.care_tips
     FROM categories AS c
     LEFT JOIN media_assets AS cover ON cover.id = c.cover_media_id
     LEFT JOIN products AS p ON ${listedInCategory("c.id")} AND p.removed_at IS NULL
     GROUP BY c.id, cover.object_key
     ORDER BY c.sort_order, lower(btrim(c.name)), c.id`,
  );

  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    productCount: Number(row.product_count),
    coverImageId: row.cover_media_id,
    coverUrl: row.cover_key ? getProductImageUrl(row.cover_key) : null,
    careTips: row.care_tips,
  }));
}

export async function createCategory(body: unknown) {
  await requireAdmin();
  await requirePermission("categories.manage");
  const input = parseCategoryInput(body);

  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO categories (name, slug, description, sort_order, is_active, cover_media_id, care_tips)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        input.name,
        input.slug,
        input.description,
        input.sortOrder,
        input.isActive,
        input.coverImageId,
        input.careTips,
      ],
    );
    revalidateStorefront();
    return { id: result.rows[0].id, ...input };
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

export async function updateCategory(id: string, body: unknown) {
  validateId(id);
  await requireAdmin();
  await requirePermission("categories.manage");
  const input = parseCategoryInput(body);

  try {
    const result = await db.query<{ id: string }>(
      `UPDATE categories
       SET name = $2, slug = $3, description = $4, sort_order = $5,
           is_active = $6, cover_media_id = $7, care_tips = $8, updated_at = now()
       WHERE id = $1
       RETURNING id`,
      [
        id,
        input.name,
        input.slug,
        input.description,
        input.sortOrder,
        input.isActive,
        input.coverImageId,
        input.careTips,
      ],
    );
    if (result.rowCount !== 1) {
      throw new CategoryCatalogError(404, "The category was not found.");
    }
    revalidateStorefront();
    return { id, ...input };
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

export async function setCategoryActive(id: string, isActive: unknown) {
  validateId(id);
  await requireAdmin();
  await requirePermission("categories.manage");
  if (typeof isActive !== "boolean") {
    throw new CategoryValidationError("Choose a valid category status.");
  }

  try {
    const result = await db.query<{ id: string }>(
      `UPDATE categories
       SET is_active = $2, updated_at = now()
       WHERE id = $1
       RETURNING id`,
      [id, isActive],
    );
    if (result.rowCount !== 1) {
      throw new CategoryCatalogError(404, "The category was not found.");
    }
    revalidateStorefront();
    return { id, isActive };
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

const CATEGORY_IN_USE =
  "This category still has products, or products you removed earlier, so it was kept. Deactivate it to hide it from the shop.";

export async function deleteCategory(id: string) {
  validateId(id);
  await requireAdmin();
  await requirePermission("categories.manage");

  try {
    const outcome = await deleteCategoryRecord(db, id);
    if (outcome === "in-use") throw new CategoryCatalogError(409, CATEGORY_IN_USE);
    if (outcome === "missing") {
      throw new CategoryCatalogError(404, "This category has already been deleted. Reload the page.");
    }
    revalidateStorefront();
    return { id };
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

export function getCategoryApiError(error: unknown) {
  if (error instanceof AdminAuthorizationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof CategoryValidationError) {
    return { status: 400, message: error.message };
  }
  if (error instanceof SyntaxError) {
    return { status: 400, message: "The request body must be valid JSON." };
  }
  const normalized = normalizeDatabaseError(error);
  return { status: normalized.status, message: normalized.message };
}

function normalizeDatabaseError(error: unknown) {
  if (error instanceof CategoryCatalogError) return error;
  const databaseError = (
    typeof error === "object" && error !== null ? error : {}
  ) as { code?: string; constraint?: string };

  if (databaseError.code === "23505") {
    if (databaseError.constraint === "categories_name_ci_uq") {
      return new CategoryCatalogError(
        409,
        "A category with this name already exists.",
      );
    }
    if (databaseError.constraint === "categories_slug_ci_uq") {
      return new CategoryCatalogError(
        409,
        "A category with this slug already exists.",
      );
    }
    return new CategoryCatalogError(409, "This category already exists.");
  }
  // The chosen cover photo was deleted from Images in the meantime.
  if (databaseError.code === "23503" && databaseError.constraint === "categories_cover_media_id_fkey") {
    return new CategoryCatalogError(409, "That cover photo is no longer in Images. Choose another one.");
  }
  // A product was added to the category at the same moment.
  if (databaseError.code === "23503" || databaseError.code === "23001") {
    return new CategoryCatalogError(409, CATEGORY_IN_USE);
  }
  if (databaseError.code === "42501") {
    return new CategoryCatalogError(
      503,
      "The application database role does not have permission to manage categories.",
    );
  }
  return new CategoryCatalogError(500, "The category could not be saved.");
}
