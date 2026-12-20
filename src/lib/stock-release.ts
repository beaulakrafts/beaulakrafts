import "server-only";

import { after } from "next/server";
import { runCheckoutExpiryBatch } from "./checkout-expiry-worker";
import { db } from "./db";
import { releaseAbandonedPayments } from "./payment-reconciliation-worker";
import { RazorpayClient } from "./razorpay";

const RELEASE_LIMIT = 20;
const WAIT_MS = 60_000;
let lastStarted = 0;

// Unpaid orders hold stock for 15 minutes, but the scheduled job runs only
// every half hour. A failure here is left for that job, never for the customer.
export async function releaseExpiredStock() {
  if (process.env.CHECKOUT_EXPIRY_ENABLED !== "true") return;
  try {
    await runCheckoutExpiryBatch(db, RELEASE_LIMIT);
  } catch {
    console.error("Expired stock holds could not be released early.");
  }
}

// Asks Razorpay about payment windows that were opened and left, then frees their stock.
async function releaseAbandoned() {
  await releaseExpiredStock();
  if (process.env.PAYMENT_RECONCILIATION_ENABLED !== "true") return;
  try {
    await releaseAbandonedPayments(db,
      new RazorpayClient(process.env.RAZORPAY_KEY_ID ?? "", process.env.RAZORPAY_KEY_SECRET ?? ""));
  } catch {
    console.error("Abandoned payments could not be checked early.");
  }
}

// Runs after the page is sent, at most once a minute for each server.
export function releaseExpiredStockSoon() {
  if (Date.now() - lastStarted < WAIT_MS) return;
  lastStarted = Date.now();
  after(releaseAbandoned);
}
