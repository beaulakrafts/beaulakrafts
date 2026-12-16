export type StockAdjustmentInput = {
  productId: string;
  locationCode: string;
  quantityDelta: number;
  reason: string;
  idempotencyKey: string;
};

export class InventoryValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "InventoryValidationError";
    this.status = status;
  }
}

export const MAX_ADJUSTMENT = 1_000_000;
export const MAX_STOCK = 2_000_000_000;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function parseStockAdjustment(body: unknown): StockAdjustmentInput {
  if (typeof body !== "object" || body === null) {
    throw new InventoryValidationError("Enter the stock adjustment details.");
  }
  const raw = body as Record<string, unknown>;

  if (!isUuid(raw.productId)) {
    throw new InventoryValidationError("Choose a valid product.");
  }
  if (!isUuid(raw.idempotencyKey)) {
    throw new InventoryValidationError("The adjustment request is invalid.");
  }

  const locationCode =
    raw.locationCode === undefined ? "MAIN" : raw.locationCode;
  if (
    typeof locationCode !== "string" ||
    !/^[A-Za-z0-9_-]{1,50}$/.test(locationCode)
  ) {
    throw new InventoryValidationError("Choose a valid stock location.");
  }

  const delta = raw.quantityDelta;
  if (typeof delta !== "number" || !Number.isInteger(delta) || delta === 0) {
    throw new InventoryValidationError(
      "Enter a whole-number quantity change other than 0.",
    );
  }
  if (Math.abs(delta) > MAX_ADJUSTMENT) {
    throw new InventoryValidationError(
      `Adjustments cannot exceed ${MAX_ADJUSTMENT.toLocaleString("en-IN")} units.`,
    );
  }

  if (typeof raw.reason !== "string" || raw.reason.trim().length < 3) {
    throw new InventoryValidationError(
      "Enter a reason of at least 3 characters.",
    );
  }
  const reason = raw.reason.trim();
  if (reason.length > 500) {
    throw new InventoryValidationError(
      "Reasons must be 500 characters or fewer.",
    );
  }

  return {
    productId: raw.productId,
    locationCode,
    quantityDelta: delta,
    reason,
    idempotencyKey: raw.idempotencyKey,
  };
}

export type StockMovementType = "adjustment" | "receipt";

export function parseStockReceipt(body: unknown): StockAdjustmentInput {
  const input = parseStockAdjustment(body);
  if (input.quantityDelta < 0) {
    throw new InventoryValidationError(
      "Received stock must be a positive whole number.",
    );
  }
  return input;
}

export type StockQueryClient = {
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
};

export type StockMovementResult = {
  productId: string;
  quantityOnHand: number;
  quantityDelta: number;
  replayed: boolean;
};

// Runs inside the caller's transaction so a failure rolls back every write.
export async function applyStockMovement(
  client: StockQueryClient,
  input: StockAdjustmentInput,
  movementType: StockMovementType,
  adminUserId: string,
): Promise<StockMovementResult> {
  const location = await client.query(
    `SELECT id FROM inventory_locations WHERE code = $1 AND is_active`,
    [input.locationCode],
  );
  if (location.rows.length !== 1) {
    throw new InventoryValidationError("The stock location was not found.", 404);
  }
  const locationId = location.rows[0].id as string;

  const product = await client.query(`SELECT 1 FROM products WHERE id = $1`, [
    input.productId,
  ]);
  if (product.rows.length !== 1) {
    throw new InventoryValidationError("The product was not found.", 404);
  }

  // Creates a zero balance only when the product has none at this location.
  await client.query(
    `INSERT INTO inventory_balances (location_id, product_id)
     VALUES ($1, $2)
     ON CONFLICT (location_id, product_id) DO NOTHING`,
    [locationId, input.productId],
  );
  const balance = await client.query(
    `SELECT quantity_on_hand AS on_hand, quantity_reserved AS reserved
     FROM inventory_balances
     WHERE location_id = $1 AND product_id = $2
     FOR UPDATE`,
    [locationId, input.productId],
  );

  const existing = await client.query(
    `SELECT product_id, movement_type, quantity_delta, quantity_after
     FROM inventory_movements WHERE idempotency_key = $1`,
    [input.idempotencyKey],
  );
  if (existing.rows.length === 1) {
    const prior = existing.rows[0];
    if (
      prior.product_id !== input.productId ||
      prior.movement_type !== movementType ||
      prior.quantity_delta !== input.quantityDelta
    ) {
      throw new InventoryValidationError(
        "This adjustment request was already used.",
        409,
      );
    }
    return {
      productId: input.productId,
      quantityOnHand: prior.quantity_after as number,
      quantityDelta: prior.quantity_delta as number,
      replayed: true,
    };
  }

  const onHand = balance.rows[0].on_hand as number;
  const reserved = balance.rows[0].reserved as number;
  const next = computeNewQuantity(onHand, reserved, input.quantityDelta);

  await client.query(
    `INSERT INTO inventory_movements
       (location_id, product_id, movement_type, quantity_delta,
        quantity_after, idempotency_key, reason, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      locationId,
      input.productId,
      movementType,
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
  return {
    productId: input.productId,
    quantityOnHand: next,
    quantityDelta: input.quantityDelta,
    replayed: false,
  };
}

export function computeNewQuantity(
  onHand: number,
  reserved: number,
  delta: number,
) {
  const next = onHand + delta;
  if (next < 0) {
    throw new InventoryValidationError(
      `Stock cannot go below 0. Only ${onHand} on hand.`,
      409,
    );
  }
  if (next < reserved) {
    throw new InventoryValidationError(
      `Stock cannot go below the ${reserved} units reserved for orders.`,
      409,
    );
  }
  if (next > MAX_STOCK) {
    throw new InventoryValidationError("The resulting stock is too large.", 409);
  }
  return next;
}
