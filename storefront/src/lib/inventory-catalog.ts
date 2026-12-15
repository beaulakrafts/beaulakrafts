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
  applyStockMovement,
  isUuid,
  parseStockAdjustment,
  parseStockReceipt,
  type StockAdjustmentInput,
  type StockMovementType,
  type StockQueryClient,
} from "@/lib/inventory-validation";

export type StockMovementRecord = {
  id: string;
  movementType: string;
  quantityDelta: number;
  quantityAfter: number;
  reason: string | null;
  locationCode: string;
  createdAt: string;
};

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

async function recordStockMovement(
  input: StockAdjustmentInput,
  movementType: StockMovementType,
  adminUserId: string,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await applyStockMovement(
      client as unknown as StockQueryClient,
      input,
      movementType,
      adminUserId,
    );
    await client.query("COMMIT");

    if (!result.replayed) revalidatePath("/", "layout");
    return {
      productId: result.productId,
      quantityOnHand: result.quantityOnHand,
      quantityDelta: result.quantityDelta,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function adjustStock(body: unknown) {
  await requireAdmin();
  const { adminUserId } = await requirePermission("inventory.adjust");
  return recordStockMovement(parseStockAdjustment(body), "adjustment", adminUserId);
}

export async function receiveStock(body: unknown) {
  await requireAdmin();
  const { adminUserId } = await requirePermission("inventory.receive");
  return recordStockMovement(parseStockReceipt(body), "receipt", adminUserId);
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
