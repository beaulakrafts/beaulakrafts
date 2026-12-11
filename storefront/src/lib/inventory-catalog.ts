import "server-only";

import { revalidatePath } from "next/cache";
import {
  AdminAuthorizationError,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import { db } from "@/lib/db";
import {
  InventoryValidationError,
  computeNewQuantity,
  isUuid,
  parseStockAdjustment,
} from "@/lib/inventory-validation";

export type InventoryRecord = {
  productId: string;
  name: string;
  sku: string;
  locationCode: string;
  locationName: string;
  quantityOnHand: number;
  quantityReserved: number;
  availableQuantity: number;
  catalogStatus: string;
};

export type StockMovementRecord = {
  id: string;
  movementType: string;
  quantityDelta: number;
  quantityAfter: number;
  reason: string | null;
  locationCode: string;
  createdAt: string;
};

export async function getInventoryManagementData(): Promise<InventoryRecord[]> {
  await requireAdmin();
  await requirePermission("inventory.view");

  const result = await db.query<{
    product_id: string;
    name: string;
    sku: string;
    code: string;
    location_name: string;
    on_hand: number | null;
    reserved: number | null;
    catalog_status: string;
  }>(
    `SELECT p.id AS product_id, p.name, p.sku,
            l.code, l.name AS location_name,
            b.quantity_on_hand AS on_hand,
            b.quantity_reserved AS reserved,
            pa.catalog_status
     FROM products AS p
     CROSS JOIN inventory_locations AS l
     LEFT JOIN inventory_balances AS b
       ON b.product_id = p.id AND b.location_id = l.id
     LEFT JOIN product_availability AS pa ON pa.product_id = p.id
     WHERE l.is_default AND l.is_active
     ORDER BY lower(p.name), p.id`,
  );

  return result.rows.map((row) => {
    const onHand = row.on_hand ?? 0;
    const reserved = row.reserved ?? 0;
    return {
      productId: row.product_id,
      name: row.name,
      sku: row.sku,
      locationCode: row.code,
      locationName: row.location_name,
      quantityOnHand: onHand,
      quantityReserved: reserved,
      availableQuantity: onHand - reserved,
      catalogStatus: row.catalog_status ?? "draft",
    };
  });
}

export async function getStockMovements(
  productId: unknown,
): Promise<StockMovementRecord[]> {
  if (!isUuid(productId)) {
    throw new InventoryValidationError("Choose a valid product.");
  }
  await requireAdmin();
  await requirePermission("inventory.view");

  const result = await db.query<{
    id: string;
    movement_type: string;
    quantity_delta: number;
    quantity_after: number;
    reason: string | null;
    code: string;
    created_at: Date;
  }>(
    `SELECT m.id, m.movement_type, m.quantity_delta, m.quantity_after,
            m.reason, l.code, m.created_at
     FROM inventory_movements AS m
     JOIN inventory_locations AS l ON l.id = m.location_id
     WHERE m.product_id = $1
     ORDER BY m.created_at DESC, m.id
     LIMIT 50`,
    [productId],
  );

  return result.rows.map((row) => ({
    id: row.id,
    movementType: row.movement_type,
    quantityDelta: row.quantity_delta,
    quantityAfter: row.quantity_after,
    reason: row.reason,
    locationCode: row.code,
    createdAt: row.created_at.toISOString(),
  }));
}

export async function adjustStock(body: unknown) {
  await requireAdmin();
  const { adminUserId } = await requirePermission("inventory.adjust");
  const input = parseStockAdjustment(body);

  const client = await db.connect();
  try {
    await client.query("BEGIN");

    const location = await client.query<{ id: string }>(
      `SELECT id FROM inventory_locations WHERE code = $1 AND is_active`,
      [input.locationCode],
    );
    if (location.rowCount !== 1) {
      throw new InventoryValidationError("The stock location was not found.", 404);
    }
    const locationId = location.rows[0].id;

    const product = await client.query(
      `SELECT 1 FROM products WHERE id = $1`,
      [input.productId],
    );
    if (product.rowCount !== 1) {
      throw new InventoryValidationError("The product was not found.", 404);
    }

    // Creates a zero balance only when the product has none at this location.
    await client.query(
      `INSERT INTO inventory_balances (location_id, product_id)
       VALUES ($1, $2)
       ON CONFLICT (location_id, product_id) DO NOTHING`,
      [locationId, input.productId],
    );
    const balance = await client.query<{ on_hand: number; reserved: number }>(
      `SELECT quantity_on_hand AS on_hand, quantity_reserved AS reserved
       FROM inventory_balances
       WHERE location_id = $1 AND product_id = $2
       FOR UPDATE`,
      [locationId, input.productId],
    );

    const existing = await client.query<{
      product_id: string;
      quantity_delta: number;
      quantity_after: number;
    }>(
      `SELECT product_id, quantity_delta, quantity_after
       FROM inventory_movements WHERE idempotency_key = $1`,
      [input.idempotencyKey],
    );
    if (existing.rowCount === 1) {
      const prior = existing.rows[0];
      if (
        prior.product_id !== input.productId ||
        prior.quantity_delta !== input.quantityDelta
      ) {
        throw new InventoryValidationError(
          "This adjustment request was already used.",
          409,
        );
      }
      await client.query("COMMIT");
      return {
        productId: input.productId,
        quantityOnHand: prior.quantity_after,
        quantityDelta: prior.quantity_delta,
      };
    }

    const { on_hand: onHand, reserved } = balance.rows[0];
    const next = computeNewQuantity(onHand, reserved, input.quantityDelta);

    await client.query(
      `INSERT INTO inventory_movements
         (location_id, product_id, movement_type, quantity_delta,
          quantity_after, idempotency_key, reason, created_by)
       VALUES ($1, $2, 'adjustment', $3, $4, $5, $6, $7)`,
      [
        locationId,
        input.productId,
        input.quantityDelta,
        next,
        input.idempotencyKey,
        input.reason,
        adminUserId,
      ],
    );
    await client.query(
      `UPDATE inventory_balances
       SET quantity_on_hand = $3, updated_at = now()
       WHERE location_id = $1 AND product_id = $2`,
      [locationId, input.productId, next],
    );
    await client.query("COMMIT");

    revalidatePath("/", "layout");
    return {
      productId: input.productId,
      quantityOnHand: next,
      quantityDelta: input.quantityDelta,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function getInventoryApiError(error: unknown) {
  if (error instanceof AdminAuthorizationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof InventoryValidationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof SyntaxError) {
    return { status: 400, message: "The request body must be valid JSON." };
  }
  const code = (error as { code?: string } | null)?.code;
  if (code === "42501") {
    return {
      status: 503,
      message:
        "The application database role does not have permission to manage inventory.",
    };
  }
  if (code === "23514" || code === "23505") {
    return {
      status: 409,
      message: "The stock change conflicts with the current stock. Refresh and try again.",
    };
  }
  return { status: 500, message: "The stock adjustment could not be saved." };
}
