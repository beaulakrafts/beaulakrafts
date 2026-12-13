import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { requirePermission } from "@/lib/admin-auth";
import { readCheckoutBody } from "@/lib/checkout-request";
import { db } from "@/lib/db";
import { getOrderApiError } from "@/lib/order-catalog";
import { reconcilePaidOrderStock } from "@/lib/order-fulfilment-core";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    await requirePermission("orders.view");
    await requirePermission("orders.update");
    await requirePermission("inventory.adjust");
    const { adminUserId } = await requirePermission("payments.review");
    const { id } = await context.params;
    const parsed = await readCheckoutBody(request);
    if (parsed.error) return parsed.error;
    return Response.json(await reconcilePaidOrderStock(
      db, id, adminUserId, parsed.body.consolidated === true, parsed.body.parcelVerified === true,
    ), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(getOrderApiError(error));
  }
}
