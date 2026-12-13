import { chargeableWeightGrams } from "./delhivery.ts";
import { isUuid } from "./inventory-validation.ts";
import { validateReservationItems } from "./order-fulfilment-core.ts";
import { OrderValidationError } from "./order-validation.ts";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";

type ParcelInput = {
  id: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  grossWeightGrams: string;
};

function measured(value: unknown, places: number, max: number): string {
  if (typeof value !== "string" || !new RegExp(`^\\d{1,9}(?:\\.\\d{1,${places}})?$`).test(value)) {
    throw new OrderValidationError("Enter valid measured parcel dimensions and gross weight.");
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > max) {
    throw new OrderValidationError("Enter valid measured parcel dimensions and gross weight.");
  }
  return number.toFixed(places);
}

export async function saveDelhiveryPickup(
  pool: CheckoutPool, input: { name: string; pincode: string; active: boolean }, adminId: string,
) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!isUuid(adminId) || !name || name.length > 200 || name.includes("\0") ||
      typeof input.pincode !== "string" || !/^[1-9]\d{5}$/.test(input.pincode) ||
      typeof input.active !== "boolean") {
    throw new OrderValidationError("Enter a pickup name, six-digit PIN and active status.");
  }
  return checkoutTransaction(pool, async (client) => {
    await client.query(
      `INSERT INTO delhivery_pickup_settings (singleton, pickup_name, pickup_pincode, is_active, updated_by)
       VALUES (true, $1, $2, $3, $4)
       ON CONFLICT (singleton) DO UPDATE SET pickup_name = EXCLUDED.pickup_name,
         pickup_pincode = EXCLUDED.pickup_pincode, is_active = EXCLUDED.is_active,
         updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by`,
      [name, input.pincode, input.active, adminId],
    );
    return { saved: true };
  });
}

export async function startPacking(
  pool: CheckoutPool,
  orderId: string,
  input: { consolidated: boolean; extensionMinutes: number },
  adminId: string,
) {
  if (!isUuid(orderId) || !isUuid(adminId) || input.consolidated !== true ||
      !Number.isInteger(input.extensionMinutes) || input.extensionMinutes < 1 || input.extensionMinutes > 120) {
    throw new OrderValidationError("Confirm physical consolidation and provide a valid packing extension.");
  }
  return checkoutTransaction(pool, async (client) => {
    const orders = await client.query("SELECT status FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (orders.rows.length !== 1) throw new OrderValidationError("The order was not found.", 404);
    if (orders.rows[0].status !== "pending_shipping") {
      throw new OrderValidationError("Only orders awaiting shipping can enter packing.", 409);
    }
    const existing = await client.query(
      `SELECT p.status, p.extension_expires_at, r.status AS reservation_status,
              r.expires_at > clock_timestamp() AS active
       FROM order_packing p JOIN inventory_reservations r ON r.id = p.reservation_id
       WHERE p.order_id = $1`,
      [orderId],
    );
    if (existing.rows.length) {
      if (existing.rows[0].status === "revalidation_required" ||
          existing.rows[0].reservation_status !== "active" || existing.rows[0].active !== true) {
        throw new OrderValidationError("The packed stock requires revalidation.", 409);
      }
      return { started: false, expiresAt: existing.rows[0].extension_expires_at };
    }
    const pickup = await client.query(
      "SELECT pickup_name, pickup_pincode FROM delhivery_pickup_settings WHERE singleton AND is_active FOR SHARE",
    );
    if (pickup.rows.length !== 1) {
      throw new OrderValidationError("Configure an active central Delhivery pickup before packing.", 409);
    }
    const attempts = await client.query(
      `SELECT id, status, provider_order_id, provider_payment_id, checkout_signature_verified_at, captured_at
       FROM payment_attempts WHERE order_id = $1 ORDER BY id FOR UPDATE`,
      [orderId],
    );
    if (attempts.rows.length !== 1 || attempts.rows[0].status !== "awaiting_shipping" ||
        attempts.rows[0].provider_order_id != null || attempts.rows[0].provider_payment_id != null ||
        attempts.rows[0].checkout_signature_verified_at != null || attempts.rows[0].captured_at != null) {
      throw new OrderValidationError("Payment requires reconciliation before packing.", 409);
    }
    const reservations = await client.query(
      `SELECT id FROM inventory_reservations
       WHERE order_id = $1 AND payment_attempt_id = $2 AND status = 'active'
         AND expires_at > clock_timestamp() FOR UPDATE`,
      [orderId, attempts.rows[0].id],
    );
    if (reservations.rows.length !== 1 || typeof reservations.rows[0].id !== "string") {
      throw new OrderValidationError("The stock reservation has expired or requires reconciliation.", 409);
    }
    await validateReservationItems(client, orderId, reservations.rows[0].id);
    const extended = await client.query(
      "SELECT public.begin_order_packing($1, $2, $3) AS expires_at",
      [orderId, adminId, input.extensionMinutes],
    );
    return { started: true, expiresAt: extended.rows[0].expires_at };
  });
}

export async function recordParcel(pool: CheckoutPool, orderId: string, input: ParcelInput, adminId: string) {
  if (!isUuid(orderId) || !isUuid(adminId) || !input || !isUuid(input.id)) {
    throw new OrderValidationError("The parcel request is invalid.");
  }
  const length = measured(input.lengthCm, 2, 99_999_999);
  const width = measured(input.widthCm, 2, 99_999_999);
  const height = measured(input.heightCm, 2, 99_999_999);
  const weight = measured(input.grossWeightGrams, 3, 999_999_999);
  chargeableWeightGrams({
    lengthCm: Number(length), widthCm: Number(width), heightCm: Number(height), grossWeightGrams: Number(weight),
  });
  return checkoutTransaction(pool, async (client) => {
    const order = await client.query("SELECT status FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (order.rows.length !== 1) throw new OrderValidationError("The order was not found.", 404);
    const packing = await client.query(
      `SELECT p.status, r.status AS reservation_status, r.expires_at > clock_timestamp() AS active
       FROM order_packing p JOIN inventory_reservations r ON r.id = p.reservation_id
       WHERE p.order_id = $1 FOR UPDATE OF p, r`,
      [orderId],
    );
    if (packing.rows.length !== 1 || packing.rows[0].status !== "packing" ||
        packing.rows[0].reservation_status !== "active" || packing.rows[0].active !== true ||
        order.rows[0].status !== "pending_shipping") {
      throw new OrderValidationError("Packing is unavailable or the stock requires revalidation.", 409);
    }
    const existing = await client.query(
      `SELECT order_id, length_cm::text, width_cm::text, height_cm::text, gross_weight_g::text, voided_at
       FROM order_parcels WHERE id = $1`,
      [input.id],
    );
    if (existing.rows.length) {
      const row = existing.rows[0];
      if (row.voided_at != null || row.order_id !== orderId || row.length_cm !== length || row.width_cm !== width ||
          row.height_cm !== height || row.gross_weight_g !== weight) {
        throw new OrderValidationError("This parcel request conflicts with an existing parcel.", 409);
      }
      return { id: input.id, created: false };
    }
    await client.query(
      `INSERT INTO order_parcels (id, order_id, length_cm, width_cm, height_cm, gross_weight_g, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [input.id, orderId, length, width, height, weight, adminId],
    );
    return { id: input.id, created: true };
  });
}

export async function finishPacking(pool: CheckoutPool, orderId: string) {
  if (!isUuid(orderId)) throw new OrderValidationError("The order was not found.", 404);
  return checkoutTransaction(pool, async (client) => {
    const order = await client.query("SELECT status FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (order.rows.length !== 1) throw new OrderValidationError("The order was not found.", 404);
    const packing = await client.query(
      `SELECT p.status, p.pickup_name, p.pickup_pincode, r.status AS reservation_status,
              r.expires_at > clock_timestamp() AS active
       FROM order_packing p JOIN inventory_reservations r ON r.id = p.reservation_id
       WHERE p.order_id = $1 FOR UPDATE OF p, r`,
      [orderId],
    );
    const row = packing.rows[0];
    if (!row || order.rows[0].status !== "pending_shipping" ||
        !["packing", "ready"].includes(row.status as string) ||
        row.reservation_status !== "active" || row.active !== true) {
      throw new OrderValidationError("Packing is unavailable or the stock requires revalidation.", 409);
    }

    const pickup = await client.query(
      `SELECT 1 FROM delhivery_pickup_settings
       WHERE singleton AND is_active AND pickup_name = $1 AND pickup_pincode = $2 FOR SHARE`,
      [row.pickup_name, row.pickup_pincode],
    );
    if (pickup.rows.length !== 1) {
      throw new OrderValidationError("The central pickup changed or is inactive. Review packing.", 409);
    }
    const parcels = await client.query("SELECT id FROM order_parcels WHERE order_id = $1 AND voided_at IS NULL", [orderId]);
    if (parcels.rows.length === 0) throw new OrderValidationError("Record at least one measured parcel.", 409);
    if (row.status === "ready") return { ready: true, replayed: true };
    await client.query("UPDATE order_packing SET status = 'ready' WHERE order_id = $1", [orderId]);
    return { ready: true, replayed: false };
  });
}

export async function revisePacking(
  pool: CheckoutPool, orderId: string, input: { action: "reopen" | "void"; parcelId?: string }, adminId: string,
) {
  if (!isUuid(orderId) || !isUuid(adminId) || (input.action === "void" && !isUuid(input.parcelId))) {
    throw new OrderValidationError("The packing request is invalid.");
  }
  return checkoutTransaction(pool, async (client) => {
    const orders = await client.query("SELECT status FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const packing = await client.query(
      `SELECT p.status, r.status AS reservation_status, r.expires_at > clock_timestamp() AS active
       FROM order_packing p JOIN inventory_reservations r ON r.id = p.reservation_id
       WHERE p.order_id = $1 FOR UPDATE OF p, r`, [orderId],
    );
    if (orders.rows[0]?.status !== "pending_shipping" || !packing.rows[0] ||
        packing.rows[0].reservation_status !== "active" || packing.rows[0].active !== true) {
      throw new OrderValidationError("The stock requires revalidation before editing packing.", 409);
    }
    if (input.action === "reopen") {
      if (packing.rows[0].status === "packing") return { changed: false };
      if (packing.rows[0].status !== "ready") throw new OrderValidationError("Packing cannot be edited.", 409);
      const quotes = await client.query("SELECT id FROM order_shipping_quotes WHERE order_id = $1 LIMIT 1", [orderId]);
      if (quotes.rows.length) throw new OrderValidationError("Packing cannot be edited after a quote has been requested.", 409);
      await client.query("UPDATE order_packing SET status = 'packing' WHERE order_id = $1", [orderId]);
      return { changed: true };
    }
    if (packing.rows[0].status !== "packing") throw new OrderValidationError("Reopen packing before removing a parcel.", 409);
    const parcel = await client.query("SELECT voided_at FROM order_parcels WHERE id = $1 AND order_id = $2 FOR UPDATE", [input.parcelId, orderId]);
    if (parcel.rows.length !== 1) throw new OrderValidationError("The parcel was not found.", 404);
    if (parcel.rows[0].voided_at != null) return { changed: false };
    await client.query("UPDATE order_parcels SET voided_at = clock_timestamp(), voided_by = $3 WHERE id = $1 AND order_id = $2", [input.parcelId, orderId, adminId]);
    return { changed: true };
  });
}

export async function recordCarrierInvoice(
  pool: CheckoutPool, orderId: string, input: { reference: string; amount: string }, adminId: string,
) {
  const reference = typeof input.reference === "string" ? input.reference.trim() : "";
  if (!isUuid(orderId) || !isUuid(adminId) || !reference || reference.length > 200 || reference.includes("\0") ||
      typeof input.amount !== "string" || !/^\d{1,10}(?:\.\d{1,2})?$/.test(input.amount)) {
    throw new OrderValidationError("Enter a carrier invoice reference and amount.");
  }
  const amount = Number(input.amount).toFixed(2);
  return checkoutTransaction(pool, async (client) => {
    const orders = await client.query("SELECT id, shipping_amount::text FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (orders.rows.length !== 1) throw new OrderValidationError("The order was not found.", 404);
    if (typeof orders.rows[0].shipping_amount !== "string") {
      throw new OrderValidationError("Accept the customer shipping quote before recording the carrier invoice.", 409);
    }
    const previous = await client.query(
      "SELECT order_id, amount::text FROM carrier_shipping_invoices WHERE carrier_reference = $1",
      [reference],
    );
    if (previous.rows.length) {
      if (previous.rows[0].order_id !== orderId || previous.rows[0].amount !== amount) {
        throw new OrderValidationError("This invoice reference conflicts with an existing invoice.", 409);
      }
      return { recorded: false };
    }
    const inserted = await client.query(
      `INSERT INTO carrier_shipping_invoices (order_id, carrier_reference, amount, customer_shipping_amount, recorded_by)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
      [orderId, reference, amount, orders.rows[0].shipping_amount, adminId],
    );
    if (inserted.rows.length !== 1) throw new OrderValidationError("An invoice is already recorded for this order or reference.", 409);
    return { recorded: true };
  });
}
