import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { requirePermission } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { getOrderApiError } from "@/lib/order-catalog";
import { saveDelhiveryPickup } from "@/lib/packing-workflow";
import { readCheckoutBody } from "@/lib/checkout-request";

export const runtime = "nodejs";

export async function GET() {
  try {
    await requirePermission("settings.view");
    const result = await db.query(
      "SELECT pickup_name, pickup_pincode, is_active FROM delhivery_pickup_settings WHERE singleton",
    );
    return Response.json({ pickup: result.rows[0] ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(getOrderApiError(error));
  }
}

export async function PUT(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    const { adminUserId } = await requirePermission("settings.manage");
    const parsed = await readCheckoutBody(request);
    if (parsed.error) return parsed.error;
    const { name, pincode, active } = parsed.body;
    if (typeof name !== "string" || typeof pincode !== "string" || typeof active !== "boolean") {
      return Response.json({ error: "Enter the pickup details." }, { status: 400 });
    }
    return Response.json(await saveDelhiveryPickup(db, { name, pincode, active }, adminUserId));
  } catch (error) {
    return apiError(getOrderApiError(error));
  }
}
