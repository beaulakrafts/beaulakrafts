import { apiError, isSameOrigin, originRejected } from "@/lib/admin-api";
import { requirePermission } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { getOrderApiError } from "@/lib/order-catalog";
import { reconcilePayment } from "@/lib/payment-reconciliation";
import { RazorpayClient, RazorpayUnavailable, REFUND_RECONCILIATION_READY } from "@/lib/razorpay";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isSameOrigin(request)) return originRejected();
  try {
    await requirePermission("orders.view");
    const { adminUserId } = await requirePermission("payments.review");
    if (!REFUND_RECONCILIATION_READY) {
      return Response.json({ error: "Payment reconciliation is unavailable. Stock remains protected." }, { status: 503 });
    }
    const { id } = await context.params;
    const client = new RazorpayClient(process.env.RAZORPAY_KEY_ID ?? "", process.env.RAZORPAY_KEY_SECRET ?? "");
    return Response.json(await reconcilePayment(db, id, adminUserId, client), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof RazorpayUnavailable) {
      console.error("Razorpay reconciliation is unavailable.");
      return Response.json({ error: "Razorpay could not be verified. Stock remains protected." }, { status: 503 });
    }
    return apiError(getOrderApiError(error));
  }
}
