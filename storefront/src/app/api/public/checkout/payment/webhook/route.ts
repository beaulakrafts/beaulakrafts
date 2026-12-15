import { after } from "next/server";
import { db } from "@/lib/db";
import { sendOrderAlerts } from "@/lib/order-alerts";
import { REFUND_RECONCILIATION_READY } from "@/lib/razorpay";
import { handleGatedRazorpayWebhook } from "@/lib/razorpay-request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const response = await handleGatedRazorpayWebhook(
    request, db, process.env.RAZORPAY_WEBHOOK_SECRET ?? "",
    REFUND_RECONCILIATION_READY && process.env.RAZORPAY_WEBHOOK_ENABLED === "true",
  );
  // Runs after Razorpay has its answer; the half-hourly job retries anything missed.
  if (response.ok) {
    after(() => sendOrderAlerts(db).catch((error) => console.error("New-order alerts could not run.", error)));
  }
  return response;
}
