import "server-only";

import {
  AdminAuthorizationError,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import { db } from "@/lib/db";

export type FragranceRecord = {
  id: string;
  name: string;
  isActive: boolean;
  productCount: number;
  createdAt: string;
};

export class FragranceCatalogError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "FragranceCatalogError";
  }
}

function validateName(rawName: unknown) {
  if (typeof rawName !== "string") {
    throw new FragranceCatalogError(400, "Enter a fragrance name.");
  }
  const name = rawName.trim();
  if (!name) {
    throw new FragranceCatalogError(400, "Enter a fragrance name.");
  }
  if (name.length > 100) {
    throw new FragranceCatalogError(400, "Fragrance names must be 100 characters or fewer.");
  }
  return name;
}

function validateId(id: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
  ) {
    throw new FragranceCatalogError(404, "The fragrance was not found.");
  }
}

export async function getFragranceManagementData() {
  await requireAdmin();
  await requirePermission("catalog_options.manage");

  const result = await db.query<{
    id: string;
    name: string;
    is_active: boolean;
    product_count: string;
    created_at: Date;
  }>(
    `SELECT f.id, f.name, f.is_active,
            COUNT(pf.product_id)::text AS product_count,
            f.created_at
     FROM fragrances AS f
     LEFT JOIN product_fragrances AS pf ON pf.fragrance_id = f.id
     GROUP BY f.id, f.name, f.is_active, f.created_at
     ORDER BY lower(btrim(f.name)), f.id`,
  );

  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    isActive: row.is_active,
    productCount: Number(row.product_count),
    createdAt: row.created_at.toISOString(),
  })) satisfies FragranceRecord[];
}

export async function createFragrance(rawName: unknown) {
  await requireAdmin();
  await requirePermission("catalog_options.manage");
  const name = validateName(rawName);

  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO fragrances (name, is_active)
       VALUES ($1, true)
       RETURNING id`,
      [name],
    );
    return { id: result.rows[0].id, name };
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

export async function updateFragrance(
  id: string,
  rawName: unknown,
  rawIsActive: unknown,
) {
  validateId(id);
  await requireAdmin();
  await requirePermission("catalog_options.manage");
  const name = validateName(rawName);
  if (typeof rawIsActive !== "boolean") {
    throw new FragranceCatalogError(400, "Choose a valid fragrance status.");
  }

  try {
    const result = await db.query<{ id: string }>(
      `UPDATE fragrances
       SET name = $2, is_active = $3
       WHERE id = $1
       RETURNING id`,
      [id, name, rawIsActive],
    );
    if (result.rowCount !== 1) {
      throw new FragranceCatalogError(404, "The fragrance was not found.");
    }
    return { id, name, isActive: rawIsActive };
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

export async function deactivateFragrance(id: string) {
  validateId(id);
  await requireAdmin();
  await requirePermission("catalog_options.manage");

  try {
    const result = await db.query<{ id: string }>(
      `UPDATE fragrances
       SET is_active = false
       WHERE id = $1
       RETURNING id`,
      [id],
    );
    if (result.rowCount !== 1) {
      throw new FragranceCatalogError(404, "The fragrance was not found.");
    }
    return { id, isActive: false };
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

export async function activateFragrance(id: string) {
  validateId(id);
  await requireAdmin();
  await requirePermission("catalog_options.manage");

  try {
    const result = await db.query<{ id: string }>(
      `UPDATE fragrances
       SET is_active = true
       WHERE id = $1
       RETURNING id`,
      [id],
    );
    if (result.rowCount !== 1) {
      throw new FragranceCatalogError(404, "The fragrance was not found.");
    }
    return { id, isActive: true };
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

export function getFragranceApiError(error: unknown) {
  if (error instanceof AdminAuthorizationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof FragranceCatalogError) {
    return { status: error.status, message: error.message };
  }
  return normalizeDatabaseError(error);
}

function normalizeDatabaseError(error: unknown) {
  if (error instanceof FragranceCatalogError) return error;
  if (typeof error !== "object" || error === null) {
    return new FragranceCatalogError(500, "The fragrance could not be saved.");
  }
  const databaseError = error as { code?: string; constraint?: string };
  if (databaseError.code === "23505") {
    if (databaseError.constraint === "fragrances_name_ci_uq") {
      return new FragranceCatalogError(
        409,
        "A fragrance with this name already exists.",
      );
    }
  }
  if (databaseError.code === "42501") {
    return new FragranceCatalogError(
      503,
      "The application database role does not have permission to manage fragrances.",
    );
  }
  return new FragranceCatalogError(500, "The fragrance could not be saved.");
}
