import { createHash } from "node:crypto";
import { getCheckoutCatalog, lockCheckoutCatalog } from "./checkout-catalog.ts";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { checkoutLineTotal, checkoutUnitPricing } from "./checkout-validation.ts";
import { isUuid, type StockQueryClient } from "./inventory-validation.ts";
import { deductReservedStock, validateReservationItems } from "./order-fulfilment-core.ts";
import { toCents } from "./order-fulfilment-validation.ts";
import { OrderValidationError } from "./order-validation.ts";
import { hashGuestToken } from "./shipping-workflow.ts";
import { upfrontShipping } from "./upfront-shipping.ts";
import { registerConfirmationAccess } from "./payment-confirmation.ts";
import { RazorpayUnavailable, verifyCheckoutSignature, type RazorpayProvider } from "./razorpay.ts";

async function paymentContext(client: StockQueryClient, orderId: string, token: unknown) {
  const hash = hashGuestToken(token);
  if (!isUuid(orderId)) throw new OrderValidationError("Order access is unavailable.", 403);
  const orders = await client.query(
    `SELECT o.status, o.paid_at, o.items_subtotal::text, o.total_amount::text, o.shipping_amount::text
     FROM orders o JOIN guest_order_access a ON a.order_id = o.id
     WHERE o.id = $1 AND a.token_hash = $2 AND a.revoked_at IS NULL
       AND a.expires_at > clock_timestamp() FOR UPDATE OF o`, [orderId, hash],
  );
  const order = orders.rows[0];
  if (!order) throw new OrderValidationError("Order access is unavailable.", 403);
  if (order.status === "pending_shipping") {
    throw new OrderValidationError("Accept a current shipping quote with an active reservation before payment.", 409);
  }
  const attempts = await client.query(
    `SELECT id, status, amount::text, provider_order_id, provider_payment_id,
            checkout_signature_verified_at, captured_at
     FROM payment_attempts WHERE order_id = $1 ORDER BY id FOR UPDATE`, [orderId],
  );
  const attempt = attempts.rows[0];
  if (order.status !== "pending_payment" || order.paid_at != null || attempts.rows.length !== 1 ||
      attempt.status !== "created" || attempt.provider_payment_id != null ||
      attempt.checkout_signature_verified_at != null || attempt.captured_at != null ||
      typeof order.total_amount !== "string" || attempt.amount !== order.total_amount ||
      typeof order.shipping_amount !== "string" || typeof order.items_subtotal !== "string") {
    throw new OrderValidationError("This payment requires reconciliation.", 409);
  }
  const upfront = await upfrontShipping(client, orderId);
  if (upfront) {
    const held = await client.query(
      `SELECT id, EXTRACT(EPOCH FROM expires_at - clock_timestamp())::int AS seconds_left
       FROM inventory_reservations
       WHERE order_id = $1 AND payment_attempt_id = $2 AND status = 'active' FOR UPDATE`, [orderId, attempt.id],
    );
    // Razorpay's window needs at least a minute before the stock hold ends.
    if (held.rows.length !== 1 || Number(held.rows[0].seconds_left) < 90) {
      throw new OrderValidationError("This order has expired. Please start again from your cart.", 409);
    }
    if (upfront.amount !== order.shipping_amount) {
      throw new OrderValidationError("This payment requires reconciliation.", 409);
    }
    await validateReservationItems(client, orderId, held.rows[0].id as string);
    const amount = await verifiedOrderAmount(client, orderId, {
      items_subtotal: order.items_subtotal, shipping_amount: order.shipping_amount, total_amount: order.total_amount,
    });
    return { attemptId: attempt.id as string, providerOrderId: attempt.provider_order_id as string | null, amount,
      secondsLeft: Number(held.rows[0].seconds_left) };
  }
  const reservations = await client.query(
    `SELECT r.id, r.status, r.expires_at > clock_timestamp() AS active, p.status AS packing_status,
            p.pickup_name, p.pickup_pincode
     FROM inventory_reservations r JOIN order_packing p ON p.reservation_id = r.id
     WHERE r.order_id = $1 AND r.payment_attempt_id = $2 FOR UPDATE OF r, p`,
    [orderId, attempt.id],
  );
  const reservation = reservations.rows[0];
  const quotes = await client.query(
    `SELECT amount::text, parcel_id, accepted_at, expires_at > clock_timestamp() AS valid,
            response->>'amount' = amount::text AS matches_carrier_rate
     FROM order_shipping_quotes WHERE order_id = $1 ORDER BY quoted_at DESC, id DESC LIMIT 1 FOR UPDATE`,
    [orderId],
  );
  const quote = quotes.rows[0];
  const parcel = await client.query(
    "SELECT id FROM order_parcels WHERE order_id = $1 AND voided_at IS NULL ORDER BY id", [orderId],
  );
  const pickup = await client.query(
    `SELECT 1 FROM delhivery_pickup_settings WHERE singleton AND is_active
     AND pickup_name = $1 AND pickup_pincode = $2 FOR SHARE`,
    [reservation?.pickup_name, reservation?.pickup_pincode],
  );
  if (!reservation || reservation.status !== "active" || reservation.active !== true ||
      reservation.packing_status !== "ready" || !quote || quote.accepted_at == null ||
      quote.valid !== true || quote.matches_carrier_rate !== true ||
      quote.amount !== order.shipping_amount || typeof reservation.id !== "string" ||
      parcel.rows.length !== 1 || parcel.rows[0].id !== quote.parcel_id || pickup.rows.length !== 1) {
    throw new OrderValidationError("Accept a current shipping quote with an active reservation before payment.", 409);
  }
  await validateReservationItems(client, orderId, reservation.id);
  const amount = await verifiedOrderAmount(client, orderId, {
    items_subtotal: order.items_subtotal, shipping_amount: order.shipping_amount, total_amount: order.total_amount,
  });
  return { attemptId: attempt.id as string, providerOrderId: attempt.provider_order_id as string | null, amount,
    secondsLeft: null };
}

// Rechecks saved prices against the current catalogue and returns the total in paise.
async function verifiedOrderAmount(
  client: StockQueryClient, orderId: string,
  order: { items_subtotal: string; shipping_amount: string; total_amount: string },
) {
  const lines = await client.query(
    `SELECT product_id, quantity, pricing_source, unit_price_snapshot::text, line_total_snapshot::text,
            bulk_pricing_tier_id, bulk_tier_snapshot
     FROM order_items WHERE order_id = $1 ORDER BY id`, [orderId],
  );
  const items = lines.rows.map((line) => {
    if (typeof line.product_id !== "string" || typeof line.quantity !== "number" ||
        !Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
        typeof line.unit_price_snapshot !== "string" || typeof line.line_total_snapshot !== "string") {
      throw new OrderValidationError("Order pricing requires review.", 409);
    }
    return {
      productId: line.product_id, quantity: line.quantity,
      unitPrice: line.unit_price_snapshot, lineTotal: line.line_total_snapshot,
      pricingSource: line.pricing_source, tierId: line.bulk_pricing_tier_id, tierSnapshot: line.bulk_tier_snapshot,
    };
  });
  await lockCheckoutCatalog(client, items.map((item) => item.productId));
  const products = await getCheckoutCatalog(client, items.map((item) => item.productId));
  const byId = new Map(products.map((product) => [product.id, product]));
  let subtotal = BigInt(0);
  if (!items.length) throw new OrderValidationError("Order pricing requires review.", 409);
  for (const line of items) {
    const product = byId.get(line.productId);
    if (!product || line.quantity < product.minimumOrderQuantity) {
      throw new OrderValidationError("A product is no longer available. Contact support before payment.", 409);
    }
    const { unitPrice, tier } = checkoutUnitPricing(product, line.quantity);
    const snapshot = line.tierSnapshot;
    const tierMatches = tier
      ? line.pricingSource === "bulk_tier" && line.tierId === tier.id &&
        snapshot && typeof snapshot === "object" && "id" in snapshot && "minimumQuantity" in snapshot &&
        "maximumQuantity" in snapshot && "unitPrice" in snapshot &&
        snapshot.id === tier.id && snapshot.minimumQuantity === tier.minimumQuantity &&
        snapshot.maximumQuantity === tier.maximumQuantity && snapshot.unitPrice === tier.unitPrice
      : line.pricingSource === "product_price" && line.tierId === null && snapshot === null;
    if (!tierMatches || line.unitPrice !== unitPrice ||
        line.lineTotal !== checkoutLineTotal(unitPrice, line.quantity)) {
      throw new OrderValidationError("Prices have changed. Contact support before payment.", 409);
    }
    subtotal += BigInt(line.lineTotal.replace(".", ""));
  }
  if (!/^\d+\.\d{2}$/.test(order.items_subtotal) ||
      !/^\d+\.\d{2}$/.test(order.shipping_amount) ||
      !/^\d+\.\d{2}$/.test(order.total_amount) ||
      subtotal !== BigInt(order.items_subtotal.replace(".", "")) ||
      subtotal + BigInt(order.shipping_amount.replace(".", "")) !== BigInt(order.total_amount.replace(".", ""))) {
    throw new OrderValidationError("Order pricing requires review.", 409);
  }
  const amount = toCents(order.total_amount);
  if (!Number.isSafeInteger(amount) || amount < 100) throw new OrderValidationError("The order total is invalid.", 409);
  return amount;
}

export async function initiateRazorpayOrder(pool: CheckoutPool, orderId: string, token: unknown, provider: RazorpayProvider) {
  const initial = await checkoutTransaction(pool, async (client) => {
    const hash = hashGuestToken(token);
    if (!isUuid(orderId)) throw new OrderValidationError("Order access is unavailable.", 403);
    const access = await client.query(
      `SELECT o.id FROM orders o JOIN guest_order_access a ON a.order_id = o.id
       WHERE o.id = $1 AND a.token_hash = $2 AND a.revoked_at IS NULL
         AND a.expires_at > clock_timestamp() FOR UPDATE OF o`, [orderId, hash],
    );
    if (!access.rows.length) throw new OrderValidationError("Order access is unavailable.", 403);
    await registerConfirmationAccess(client, orderId, token);
    const pending = await client.query(
      `SELECT pa.id, pa.amount::text, pa.provider_order_id, i.receipt
       FROM payment_attempts pa JOIN razorpay_order_initiations i ON i.payment_attempt_id = pa.id
       WHERE pa.order_id = $1 FOR UPDATE OF pa`, [orderId],
    );
    if (pending.rows.length === 1 && pending.rows[0].provider_order_id == null &&
        typeof pending.rows[0].amount === "string") {
      const amount = toCents(pending.rows[0].amount);
      if (!Number.isSafeInteger(amount) || amount < 100) throw new OrderValidationError("The order total is invalid.", 409);
      return { attemptId: pending.rows[0].id as string, providerOrderId: null, amount,
        receipt: pending.rows[0].receipt as string, create: false };
    }
    const context = await paymentContext(client, orderId, token);
    if (context.providerOrderId) {
      if (pending.rows.length !== 1 || typeof pending.rows[0].receipt !== "string" ||
          pending.rows[0].provider_order_id !== context.providerOrderId) {
        throw new OrderValidationError("This payment requires reconciliation.", 409);
      }
      return { ...context, receipt: pending.rows[0].receipt as string, create: false };
    }
    const receipt = context.attemptId;
    const inserted = await client.query(
      `INSERT INTO razorpay_order_initiations (payment_attempt_id, receipt) VALUES ($1, $2)
       ON CONFLICT (payment_attempt_id) DO NOTHING RETURNING receipt`, [context.attemptId, receipt],
    );
    return { ...context, receipt, create: inserted.rows.length === 1 };
  });
  const providerOrder = initial.create
    ? await checkoutTransaction(pool, async (client) => {
      const current = await paymentContext(client, orderId, token);
      if (current.attemptId !== initial.attemptId || current.providerOrderId !== null ||
          current.amount !== initial.amount) {
        throw new OrderValidationError("The order changed during payment setup. Contact support.", 409);
      }
      return provider.createOrder(initial.receipt, initial.amount);
    })
    : await provider.findOrder(initial.receipt, initial.amount);
  if (!providerOrder || !/^order_[A-Za-z0-9]+$/.test(providerOrder.id) ||
      providerOrder.receipt !== initial.receipt || providerOrder.amount !== initial.amount ||
      providerOrder.currency !== "INR" ||
      (initial.providerOrderId && providerOrder.id !== initial.providerOrderId)) throw new RazorpayUnavailable();
  const result = await checkoutTransaction(pool, async (client) => {
    // Persist the provider ID even if the quote or reservation expired during the network call.
    await client.query("SELECT id FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const attempts = await client.query(
      "SELECT provider_order_id FROM payment_attempts WHERE id = $1 AND order_id = $2 FOR UPDATE",
      [initial.attemptId, orderId],
    );
    if (!attempts.rows.length || (attempts.rows[0].provider_order_id != null &&
        attempts.rows[0].provider_order_id !== providerOrder.id)) throw new RazorpayUnavailable();
    await client.query(
      "UPDATE payment_attempts SET provider_order_id = $2, updated_at = now() WHERE id = $1",
      [initial.attemptId, providerOrder.id],
    );
    try {
      const current = await paymentContext(client, orderId, token);
      return { providerOrderId: providerOrder.id, amount: current.amount, secondsLeft: current.secondsLeft };
    } catch (error) {
      if (error instanceof OrderValidationError) return null;
      throw error;
    }
  });
  if (!result) throw new OrderValidationError("The order changed during payment setup. Contact support.", 409);
  if (!initial.create) {
    const payments = await provider.orderPayments(providerOrder.id);
    if (payments.some((payment) => payment.orderId !== providerOrder.id ||
        !/^pay_[A-Za-z0-9]+$/.test(payment.id) || payment.amount !== initial.amount ||
        payment.currency !== "INR" || payment.status !== "failed")) {
      throw new OrderValidationError("Payment is pending or requires reconciliation. Check its status before retrying.", 409);
    }
    return checkoutTransaction(pool, async (client) => {
      const current = await paymentContext(client, orderId, token);
      if (current.providerOrderId !== providerOrder.id || current.amount !== initial.amount) {
        throw new OrderValidationError("The payment changed during reconciliation.", 409);
      }
      return { providerOrderId: providerOrder.id, amount: current.amount, secondsLeft: current.secondsLeft };
    });
  }
  return result;
}

export async function verifyGuestPayment(
  pool: CheckoutPool, orderId: string, token: unknown, paymentId: string, submittedOrderId: string,
  signature: unknown, keySecret: string,
) {
  if (!/^pay_[A-Za-z0-9]+$/.test(paymentId) || !/^order_[A-Za-z0-9]+$/.test(submittedOrderId)) {
    throw new OrderValidationError("Payment verification failed.", 400);
  }
  return checkoutTransaction(pool, async (client) => {
    const hash = hashGuestToken(token);
    const order = await client.query(
      `SELECT o.id FROM orders o JOIN guest_order_access a ON a.order_id = o.id
       WHERE o.id = $1 AND a.token_hash = $2 AND a.revoked_at IS NULL
         AND a.expires_at > clock_timestamp() FOR UPDATE OF o`, [orderId, hash],
    );
    if (!order.rows.length) throw new OrderValidationError("Order access is unavailable.", 403);
    const attempts = await client.query(
      "SELECT id, provider_order_id FROM payment_attempts WHERE order_id = $1 ORDER BY id FOR UPDATE", [orderId],
    );
    if (attempts.rows.length !== 1 || attempts.rows[0].provider_order_id !== submittedOrderId ||
        !verifyCheckoutSignature(keySecret, submittedOrderId, paymentId, signature)) {
      throw new OrderValidationError("Payment verification failed.", 400);
    }
    await client.query(
      `UPDATE payment_attempts SET checkout_signature_verified_at = COALESCE(checkout_signature_verified_at, now()),
       updated_at = now() WHERE id = $1`, [attempts.rows[0].id],
    );
    return { verified: true, awaitingCapture: true };
  });
}

export type PaymentEvent = {
  eventId: string; eventType: "payment.authorized" | "payment.failed" | "payment.captured" | "order.paid";
  providerOrderId: string; paymentId: string; amount: number; currency: string; body: Buffer;
};

export type RefundEvent = {
  eventId: string; eventType: string; providerOrderId: string; paymentId: string;
  refundId: string; refundPaymentId: string; paymentAmount: number; refundAmount: number;
  paymentCurrency: string; refundCurrency: string; providerStatus: "pending" | "processed" | "failed";
  paymentCaptured: boolean; body: Buffer;
};

export async function processRefundEvent(pool: CheckoutPool, event: RefundEvent) {
  const fingerprint = createHash("sha256").update(event.body).digest("hex");
  return checkoutTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`provider-refund:${event.refundId}`]);
    const previous = await client.query(
      "SELECT payload FROM payment_webhook_events WHERE provider_event_id = $1", [event.eventId],
    );
    if (previous.rows.length) {
      if ((previous.rows[0].payload as { hash?: string } | null)?.hash !== fingerprint) {
        throw new OrderValidationError("Webhook event conflicts with an earlier event.", 409);
      }
      return { replayed: true };
    }
    const lookup = await client.query(
      "SELECT order_id FROM payment_attempts WHERE provider_order_id = $1", [event.providerOrderId],
    );
    if (lookup.rows.length !== 1) throw new RazorpayUnavailable();
    const orderId = lookup.rows[0].order_id;
    const orders = await client.query("SELECT status, paid_at FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const attempts = await client.query(
      `SELECT id, amount::text, currency, provider_payment_id
       FROM payment_attempts WHERE provider_order_id = $1 AND order_id = $2 FOR UPDATE`,
      [event.providerOrderId, orderId],
    );
    const attempt = attempts.rows[0];
    if (orders.rows.length !== 1 || attempts.rows.length !== 1 || typeof attempt.amount !== "string") {
      throw new RazorpayUnavailable();
    }
    const detailsMatch = event.paymentId === event.refundPaymentId &&
      (attempt.provider_payment_id == null || attempt.provider_payment_id === event.paymentId) &&
      event.paymentAmount === toCents(attempt.amount) && event.refundAmount <= event.paymentAmount &&
      event.paymentCurrency === attempt.currency && event.refundCurrency === attempt.currency;
    const prior = await client.query(
      `SELECT payment_attempt_id, provider_payment_id, amount_paise::text, currency, provider_status
       FROM provider_refund_events WHERE provider_refund_id = $1`, [event.refundId],
    );
    const contradicts = prior.rows.some((row) =>
      row.payment_attempt_id !== attempt.id || row.provider_payment_id !== event.refundPaymentId ||
      row.amount_paise !== String(event.refundAmount) || row.currency !== event.refundCurrency ||
      (row.provider_status === "processed" && event.providerStatus === "failed") ||
      (row.provider_status === "failed" && event.providerStatus === "processed"));
    const requests = await client.query(
      "SELECT 1 FROM refunds WHERE payment_attempt_id = $1 AND provider_refund_id = $2",
      [attempt.id, event.refundId],
    );
    const inserted = await client.query(
      `INSERT INTO payment_webhook_events
       (provider_event_id, event_type, payment_attempt_id, signature_verified_at, processing_status, payload, processed_at, failure_code)
       VALUES ($1, $2, $3, now(), $4, $5::jsonb, now(), $6)
       ON CONFLICT (provider_event_id) DO NOTHING RETURNING id`,
      [event.eventId, event.eventType, attempt.id, detailsMatch && !contradicts ? "processed" : "rejected",
        JSON.stringify({ hash: fingerprint }), detailsMatch && !contradicts ? null : "refund_conflict"],
    );
    if (!inserted.rows.length) {
      const saved = await client.query("SELECT payload FROM payment_webhook_events WHERE provider_event_id = $1", [event.eventId]);
      if ((saved.rows[0]?.payload as { hash?: string } | null)?.hash !== fingerprint) {
        throw new OrderValidationError("Webhook event conflicts with an earlier event.", 409);
      }
      return { replayed: true };
    }
    await client.query(
      `INSERT INTO provider_refund_events
       (webhook_event_id, payment_attempt_id, provider_refund_id, provider_payment_id, amount_paise, currency,
        provider_status, payment_captured, request_matched, details_match, contradicts_history, requires_review)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true)`,
      [inserted.rows[0].id, attempt.id, event.refundId, event.refundPaymentId, event.refundAmount,
        event.refundCurrency, event.providerStatus, event.paymentCaptured, requests.rows.length === 1,
        detailsMatch, contradicts],
    );
    await client.query(
      `INSERT INTO manual_payment_reviews (order_id, payment_attempt_id, reason)
       VALUES ($1, $2, $3) ON CONFLICT (payment_attempt_id) DO NOTHING`,
      [orderId, attempt.id, "Provider refund activity requires manual payment and inventory review."],
    );
    const current = orders.rows[0].status;
    const next = ["pending_shipping", "pending_payment", "payment_failed", "expired_payment", "paid", "processing"]
      .includes(current as string) ? "manual_payment_review" : current;
    if (next !== current) {
      await client.query("UPDATE orders SET status = $2, updated_at = now() WHERE id = $1", [orderId, next]);
    }
    await client.query(
      `INSERT INTO order_status_history
       (order_id, previous_status, new_status, transition_source, webhook_event_id, reason)
       VALUES ($1, $2, $3, 'refund_webhook', $4, $5)`,
      [orderId, current, next, inserted.rows[0].id,
        "Provider refund event requires manual payment and inventory review."],
    );
    return { replayed: false };
  });
}

export async function applyVerifiedCapture(
  client: StockQueryClient, orderId: string, order: { status: string; paid_at: unknown },
  attemptId: string, paymentId: string, source: { webhookId: string } | { adminId: string } | { system: true },
) {
  const reservation = await client.query(
    `SELECT status, expires_at > clock_timestamp() AS active
     FROM inventory_reservations WHERE order_id = $1 AND payment_attempt_id = $2 FOR UPDATE`,
    [orderId, attemptId],
  );
  const refundEvents = await client.query(
    "SELECT 1 FROM provider_refund_events WHERE payment_attempt_id = $1 LIMIT 1", [attemptId],
  );
  let fulfil = refundEvents.rows.length === 0 && order.status === "pending_payment" && order.paid_at == null &&
    reservation.rows.length === 1 && reservation.rows[0].status === "active" && reservation.rows[0].active === true;
  if (fulfil) {
    await client.query("SAVEPOINT payment_stock");
    try {
      await deductReservedStock(client, orderId, null);
    } catch (error) {
      await client.query("ROLLBACK TO SAVEPOINT payment_stock");
      if (!(error instanceof OrderValidationError)) throw error;
      fulfil = false;
    }
  }
  const next = fulfil ? "paid" :
    ["pending_shipping", "pending_payment", "payment_failed", "expired_payment"].includes(order.status)
      ? "manual_payment_review" : order.status;
  await client.query(
    `UPDATE payment_attempts SET provider_payment_id = $2, captured_at = now(),
     status = $3, manual_review_reason = $4, updated_at = now() WHERE id = $1`,
    [attemptId, paymentId, fulfil ? "captured" : "manual_review",
      fulfil ? null : "Captured payment requires stock and order reconciliation."],
  );
  if (!fulfil) {
    await client.query(
      `INSERT INTO manual_payment_reviews (order_id, payment_attempt_id, reason)
       VALUES ($1, $2, $3) ON CONFLICT (payment_attempt_id) DO NOTHING`,
      [orderId, attemptId, "Captured payment requires stock and order reconciliation."],
    );
  }
  await client.query(
    "UPDATE orders SET status = $2, paid_at = CASE WHEN $3 THEN COALESCE(paid_at, now()) ELSE paid_at END, updated_at = now() WHERE id = $1",
    [orderId, next, fulfil],
  );
  const webhookId = "webhookId" in source ? source.webhookId : null;
  const adminId = "adminId" in source ? source.adminId : null;
  await client.query(
    `INSERT INTO order_status_history (order_id, previous_status, new_status, transition_source, webhook_event_id, admin_user_id, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [orderId, order.status, next, webhookId ? "payment_webhook" : adminId ? "admin" : "system", webhookId, adminId,
      fulfil ? "Verified payment captured." : "Captured payment requires reconciliation."],
  );
}

export async function processPaymentEvent(pool: CheckoutPool, event: PaymentEvent) {
  const fingerprint = createHash("sha256").update(event.body).digest("hex");
  return checkoutTransaction(pool, async (client) => {
    const previous = await client.query(
      "SELECT payload FROM payment_webhook_events WHERE provider_event_id = $1", [event.eventId],
    );
    if (previous.rows.length) {
      if ((previous.rows[0].payload as { hash?: string } | null)?.hash !== fingerprint) {
        throw new OrderValidationError("Webhook event conflicts with an earlier event.", 409);
      }
      return { replayed: true };
    }
    const lookup = await client.query(
      "SELECT order_id FROM payment_attempts WHERE provider_order_id = $1", [event.providerOrderId],
    );
    if (lookup.rows.length !== 1) throw new RazorpayUnavailable();
    const orderId = lookup.rows[0].order_id as string;
    const orders = await client.query("SELECT status, paid_at FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const attempts = await client.query(
      `SELECT id, status, amount::text, currency, provider_payment_id, captured_at
       FROM payment_attempts WHERE provider_order_id = $1 AND order_id = $2 FOR UPDATE`,
      [event.providerOrderId, orderId],
    );
    const attempt = attempts.rows[0];
    if (!attempt || typeof attempt.amount !== "string") throw new RazorpayUnavailable();
    const matches = event.currency === attempt.currency && event.amount === toCents(attempt.amount) &&
      (attempt.provider_payment_id == null || attempt.provider_payment_id === event.paymentId);
    const inserted = await client.query(
      `INSERT INTO payment_webhook_events
       (provider_event_id, event_type, payment_attempt_id, signature_verified_at, processing_status, payload, processed_at, failure_code)
       VALUES ($1, $2, $3, now(), $4, $5::jsonb, now(), $6)
       ON CONFLICT (provider_event_id) DO NOTHING RETURNING id`,
      [event.eventId, event.eventType, attempt.id, matches ? "processed" : "rejected",
        JSON.stringify({ hash: fingerprint, providerOrderId: event.providerOrderId, paymentId: event.paymentId,
          amount: event.amount, currency: event.currency }),
        matches ? null : "payment_mismatch"],
    );
    if (!inserted.rows.length) {
      const saved = await client.query("SELECT payload FROM payment_webhook_events WHERE provider_event_id = $1", [event.eventId]);
      if ((saved.rows[0]?.payload as { hash?: string } | null)?.hash !== fingerprint) {
        throw new OrderValidationError("Webhook event conflicts with an earlier event.", 409);
      }
      return { replayed: true };
    }
    if (!matches && ["payment.captured", "order.paid"].includes(event.eventType)) {
      if (orders.rows[0]?.status === "pending_payment" && orders.rows[0].paid_at == null) {
        await client.query(
          "UPDATE orders SET status = 'manual_payment_review', updated_at = now() WHERE id = $1",
          [orderId],
        );
        await client.query(
          `UPDATE payment_attempts SET manual_review_reason = $2, updated_at = now() WHERE id = $1`,
          [attempt.id, "Captured payment details do not match the order; provider reconciliation is required."],
        );
        await client.query(
          `INSERT INTO order_status_history
             (order_id, previous_status, new_status, transition_source, webhook_event_id, reason)
           VALUES ($1, 'pending_payment', 'manual_payment_review', 'payment_webhook', $2, $3)`,
          [orderId, inserted.rows[0].id,
            "Captured payment details do not match the order; provider reconciliation is required."],
        );
      }
      console.error("Razorpay capture does not match the recorded payment; manual reconciliation is required.",
        { orderId, eventId: event.eventId });
      return { replayed: false };
    }
    if (!matches || !["payment.captured", "order.paid"].includes(event.eventType) || attempt.captured_at != null) {
      return { replayed: false };
    }
    await applyVerifiedCapture(client, orderId, orders.rows[0] as { status: string; paid_at: unknown },
      attempt.id as string, event.paymentId, { webhookId: inserted.rows[0].id as string });
    return { replayed: false };
  });
}
