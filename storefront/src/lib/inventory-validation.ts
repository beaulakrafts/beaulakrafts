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
