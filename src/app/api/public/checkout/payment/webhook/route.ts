import { after } from "next/server";
import { sendOrderEmails } from "@/lib/customer-emails";
import { db } from "@/lib/db";
import { warnOwner } from "@/lib/owner-warning";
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
    after(() => sendOrderEmails(db));
  } else if (response.status === 401) {
    after(() => warnOwner("paymentMessages"));
  }
  return response;
}
