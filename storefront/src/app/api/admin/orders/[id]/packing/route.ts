import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { requirePermission } from "@/lib/admin-auth";
import { readCheckoutBody } from "@/lib/checkout-request";
import { db } from "@/lib/db";
import { DelhiveryClient, DelhiveryError } from "@/lib/delhivery";
import { isUuid } from "@/lib/inventory-validation";
import { getOrderApiError } from "@/lib/order-catalog";
import { finishPacking, recordCarrierInvoice, recordParcel, revisePacking, startPacking } from "@/lib/packing-workflow";
import { requestShippingQuote } from "@/lib/shipping-workflow";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    await requirePermission("orders.view");
    await requirePermission("shipments.manage");
    const { id } = await context.params;
    if (!isUuid(id)) return Response.json({ error: "Order not found." }, { status: 404 });
    const [packing, parcels, quotes, invoices] = await Promise.all([
      db.query(
        `SELECT p.status, p.pickup_name, p.pickup_pincode, p.extension_expires_at,
                r.status AS reservation_status, r.expires_at > clock_timestamp() AS active
         FROM order_packing p JOIN inventory_reservations r ON r.id = p.reservation_id
         WHERE p.order_id = $1`, [id]),
      db.query(
        `SELECT id, length_cm::text, width_cm::text, height_cm::text, gross_weight_g::text
         FROM order_parcels WHERE order_id = $1 AND voided_at IS NULL ORDER BY recorded_at, id`, [id]),
      db.query(
        `SELECT id, amount::text, quoted_at, expires_at, accepted_at
         FROM order_shipping_quotes WHERE order_id = $1 ORDER BY quoted_at DESC, id DESC LIMIT 1`, [id]),
      db.query(
        `SELECT carrier_reference, amount::text, business_adjustment::text, recorded_at FROM carrier_shipping_invoices
         WHERE order_id = $1 ORDER BY recorded_at, id`, [id]),
    ]);
    return Response.json({ packing: packing.rows[0] ?? null, parcels: parcels.rows, quote: quotes.rows[0] ?? null, invoices: invoices.rows },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(getOrderApiError(error));
  }
}

export async function POST(request: Request, context: Context) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    await requirePermission("orders.view");
    const { adminUserId } = await requirePermission("shipments.manage");
    const { id } = await context.params;
    const parsed = await readCheckoutBody(request);
    if (parsed.error) return parsed.error;
    const body = parsed.body;
    switch (body.action) {
      case "start": {
        const minutes = Number(process.env.PACKING_RESERVATION_EXTENSION_MINUTES ?? "120");
        return Response.json(await startPacking(db, id, { consolidated: body.consolidated === true, extensionMinutes: minutes }, adminUserId));
      }
      case "parcel":
        if (typeof body.id !== "string" || typeof body.lengthCm !== "string" ||
            typeof body.widthCm !== "string" || typeof body.heightCm !== "string" ||
            typeof body.grossWeightGrams !== "string") {
          return Response.json({ error: "Enter the measured parcel details." }, { status: 400 });
        }
        return Response.json(await recordParcel(db, id, {
          id: body.id, lengthCm: body.lengthCm, widthCm: body.widthCm,
          heightCm: body.heightCm, grossWeightGrams: body.grossWeightGrams,
        }, adminUserId));
      case "finish":
        return Response.json(await finishPacking(db, id));
      case "reopen":
        return Response.json(await revisePacking(db, id, { action: "reopen" }, adminUserId));
      case "void":
        if (typeof body.parcelId !== "string") return Response.json({ error: "Choose a parcel." }, { status: 400 });
        return Response.json(await revisePacking(db, id, { action: "void", parcelId: body.parcelId }, adminUserId));
      case "invoice":
        if (typeof body.reference !== "string" || typeof body.amount !== "string") {
          return Response.json({ error: "Enter the carrier invoice details." }, { status: 400 });
        }
        return Response.json(await recordCarrierInvoice(db, id, { reference: body.reference, amount: body.amount }, adminUserId));
      case "quote": {
        const environment = process.env.DELHIVERY_ENVIRONMENT;
        if ((environment !== "staging" && environment !== "production") ||
            !process.env.DELHIVERY_API_TOKEN || typeof body.requestId !== "string") {
          return Response.json({ error: "Configure Delhivery before requesting a quote." }, { status: 503 });
        }
        const carrier = new DelhiveryClient({ token: process.env.DELHIVERY_API_TOKEN, environment });
        return Response.json(await requestShippingQuote(db, id, body.requestId, carrier));
      }
      default:
        return Response.json({ error: "The packing action is invalid." }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof DelhiveryError) {
      return Response.json({ error: error.message }, { status: error.kind === "unavailable" ? 409 : 503 });
    }
    return apiError(getOrderApiError(error));
  }
}
