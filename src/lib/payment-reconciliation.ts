import { createHmac, randomUUID } from "node:crypto";
import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { isUuid, type StockQueryClient } from "./inventory-validation.ts";
import { toCents } from "./order-fulfilment-validation.ts";
import { expireOrderReservationInTransaction } from "./order-fulfilment-core.ts";
import { OrderValidationError } from "./order-validation.ts";
import { applyVerifiedCapture } from "./razorpay-workflow.ts";
import { RazorpayConflict, RazorpayUnavailable, type RazorpayReconciliationProvider } from "./razorpay.ts";

type Actor = { adminId: string } | { system: true };

async function recordAudit(
  client: StockQueryClient, data: Record<string, string | string[] | null>,
) {
  const key = process.env.PAYMENT_RECONCILIATION_AUDIT_KEY;
  if (!key || !/^[0-9a-f]{64}$/.test(key)) {
    throw new Error("Payment reconciliation audit key is not configured.");
  }
  const payload = JSON.stringify(data);
  const signature = createHmac("sha256", Buffer.from(key, "hex")).update(payload).digest("hex");
  await client.query("SELECT public.record_payment_reconciliation_audit($1, $2)", [payload, signature]);
}

export const PAYMENT_RECONCILIATION_ESCALATED_SQL = `EXISTS (
  SELECT 1 FROM payment_reconciliation_runs r
  WHERE r.payment_attempt_id = p.id AND r.source = 'system'
  GROUP BY r.payment_attempt_id
  HAVING ((p.captured_at IS NULL AND p.status <> 'expired' AND count(*) >= 6) OR bool_or(r.outcome = 'conflict'))
     AND NOT EXISTS (
       SELECT 1 FROM payment_reconciliation_runs a
       WHERE a.payment_attempt_id = p.id AND a.source = 'admin' AND a.outcome = 'captured'
         AND a.started_at > max(r.started_at)
     )
)`;

// Started runs count towards the limit even if the worker dies before recording an outcome.
export async function nextAutomaticPayment(client: StockQueryClient, orderId: string | null = null) {
  const result = await client.query(
    `SELECT p.order_id, p.id AS attempt_id
     FROM payment_attempts p
     JOIN razorpay_order_initiations i ON i.payment_attempt_id = p.id
     LEFT JOIN LATERAL (
       SELECT count(*)::int AS attempts, max(started_at) AS last_started,
              bool_or(outcome = 'conflict') AS conflict
       FROM payment_reconciliation_runs
       WHERE payment_attempt_id = p.id AND source = 'system'
     ) r ON true
     WHERE ($1::uuid IS NULL OR p.order_id = $1)
       AND p.captured_at IS NULL AND i.created_at <= clock_timestamp() - interval '5 minutes'
       AND r.attempts < 6 AND NOT COALESCE(r.conflict, false)
       AND (r.last_started IS NULL OR r.last_started +
         interval '1 minute' * LEAST(60, 5 * power(2, GREATEST(r.attempts - 1, 0))) <= clock_timestamp())
     ORDER BY COALESCE(r.last_started, i.created_at), p.id LIMIT 1`,
    [orderId],
  );
  const row = result.rows[0];
  return row ? { orderId: row.order_id as string, attemptId: row.attempt_id as string } : null;
}

async function checkPayment(
  pool: CheckoutPool, orderId: string, actor: Actor, provider: RazorpayReconciliationProvider,
) {
  if (!isUuid(orderId) || ("adminId" in actor && !isUuid(actor.adminId))) {
    throw new OrderValidationError("Order not found.", 404);
  }
  const adminId = "adminId" in actor ? actor.adminId : null;
  const source = adminId ? "admin" : "system";
  const initial = await checkoutTransaction(pool, async (client) => {
    const exists = await client.query("SELECT id FROM orders WHERE id = $1", [orderId]);
    if (!exists.rows.length) throw new OrderValidationError("Order not found.", 404);
    const claimed = await client.query(
      `INSERT INTO payment_reconciliation_claims (order_id, token, expires_at)
       VALUES ($1, gen_random_uuid(), clock_timestamp() + interval '60 seconds')
       ON CONFLICT (order_id) DO UPDATE SET token = EXCLUDED.token, expires_at = EXCLUDED.expires_at
       WHERE payment_reconciliation_claims.expires_at <= clock_timestamp()
       RETURNING token`, [orderId],
    );
    if (!claimed.rows.length) {
      if ("system" in actor) return null;
      throw new OrderValidationError("Payment reconciliation is already in progress. Retry.", 409);
    }
    const token = claimed.rows[0].token as string;
    const candidate = source === "system" ? await nextAutomaticPayment(client, orderId) : null;
    if (source === "system" && !candidate) {
      await client.query("DELETE FROM payment_reconciliation_claims WHERE order_id = $1 AND token = $2", [orderId, token]);
      return null;
    }
    const orders = await client.query("SELECT id FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (!orders.rows.length) throw new OrderValidationError("Order not found.", 404);
    const attempts = await client.query(
      `SELECT p.id, p.amount::text, p.provider_order_id, i.receipt
       FROM payment_attempts p JOIN razorpay_order_initiations i ON i.payment_attempt_id = p.id
       WHERE p.order_id = $1 FOR UPDATE OF p`, [orderId],
    );
    const active = await client.query(
       `SELECT 1 FROM payment_reconciliation_claims
        WHERE order_id = $1 AND token = $2 AND expires_at > clock_timestamp()`, [orderId, token],
    );
    if (!active.rows.length) throw new OrderValidationError("Payment reconciliation lease expired. Retry.", 409);
    if (attempts.rows.length !== 1 || typeof attempts.rows[0].amount !== "string") {
      if (candidate) {
        const runId = randomUUID();
        await recordAudit(client, { operation: "start", runId, orderId, attemptId: candidate.attemptId,
          source, adminId, token });
        await recordAudit(client, { operation: "finish", runId, orderId, token, outcome: "conflict",
          checked: null, orderStatus: null, paymentStatuses: [], providerOrderId: null });
        await client.query("DELETE FROM payment_reconciliation_claims WHERE order_id = $1 AND token = $2", [orderId, token]);
        return null;
      }
      throw new OrderValidationError("No unique Razorpay initiation is available for this order.", 409);
    }
    const runId = randomUUID();
    await recordAudit(client, { operation: "start", runId, orderId,
      attemptId: attempts.rows[0].id as string, source, adminId, token });
    const stillActive = await client.query(
      `SELECT 1 FROM payment_reconciliation_claims
       WHERE order_id = $1 AND token = $2 AND expires_at > clock_timestamp()`, [orderId, token],
    );
    if (!stillActive.rows.length) throw new OrderValidationError("Payment reconciliation lease expired. Retry.", 409);
    return { id: attempts.rows[0].id as string, receipt: attempts.rows[0].receipt as string,
      providerOrderId: attempts.rows[0].provider_order_id as string | null,
      amount: toCents(attempts.rows[0].amount), runId, token };
  });
  if (!initial) return null;
  let outcome: "captured" | "unresolved" | "failed" | "conflict" = "failed";
  let orderStatus: string | null = null;
  let paymentStatuses: string[] = [];
  try {
    if (!Number.isSafeInteger(initial.amount) || initial.amount < 100) {
      outcome = "conflict";
      throw new RazorpayUnavailable();
    }
    const external = await provider.findOrder(initial.receipt, initial.amount, initial.providerOrderId);
    if (external && (external.receipt !== initial.receipt || external.amount !== initial.amount ||
        external.currency !== "INR" || !/^order_[A-Za-z0-9]+$/.test(external.id) ||
        (external.status != null && !["created", "attempted", "paid"].includes(external.status)) ||
        (initial.providerOrderId && initial.providerOrderId !== external.id))) {
      outcome = "conflict";
      throw new RazorpayUnavailable();
    }
    orderStatus = external?.status ?? null;
    const payments = external ? await provider.orderPayments(external.id) : [];
    if (payments.some((p) => p.orderId !== external?.id || !/^pay_[A-Za-z0-9]+$/.test(p.id) ||
        !Number.isSafeInteger(p.amount) || typeof p.currency !== "string" ||
        !["created", "authorized", "captured", "refunded", "failed"].includes(p.status))) {
      outcome = "conflict";
      throw new RazorpayUnavailable();
    }
    paymentStatuses = payments.map((payment) => payment.status);
    const captured = payments.filter((payment) => payment.status === "captured");
    const mismatched = payments.some((payment) => payment.amount !== initial.amount || payment.currency !== "INR");
    const pending = payments.some((payment) => ["created", "authorized"].includes(payment.status));
    const conflict = mismatched || captured.length > 1 || (captured.length > 0 && pending);
    const validCapture = !conflict && captured.length === 1;
    const result = await checkoutTransaction(pool, async (client) => {
      const active = await client.query(
        `SELECT 1 FROM payment_reconciliation_claims
         WHERE order_id = $1 AND token = $2 AND expires_at > clock_timestamp() FOR UPDATE`,
        [orderId, initial.token],
      );
      if (!active.rows.length) throw new OrderValidationError("Payment reconciliation lease expired. Retry.", 409);
      const orders = await client.query("SELECT status, paid_at FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
      const attempts = await client.query(
        `SELECT provider_order_id, provider_payment_id, captured_at, checkout_signature_verified_at, amount::text
         FROM payment_attempts WHERE id = $1 AND order_id = $2 FOR UPDATE`, [initial.id, orderId],
      );
      const attempt = attempts.rows[0];
      if (!orders.rows.length || !attempt || attempt.amount !== (initial.amount / 100).toFixed(2) ||
          (attempt.provider_order_id != null && external && attempt.provider_order_id !== external.id)) {
        throw new OrderValidationError("The payment changed during reconciliation. Retry.", 409);
      }
      if (external && attempt.provider_order_id == null) {
        await client.query("UPDATE payment_attempts SET provider_order_id = $2, updated_at = now() WHERE id = $1",
          [initial.id, external.id]);
      }
      if (validCapture && attempt.captured_at == null && attempt.provider_payment_id == null) {
        await applyVerifiedCapture(client, orderId, orders.rows[0] as { status: string; paid_at: unknown },
          initial.id, captured[0].id, actor);
      } else if (validCapture && attempt.captured_at != null && attempt.provider_payment_id !== captured[0].id) {
        outcome = "conflict";
        throw new OrderValidationError("The captured payment does not match the recorded payment.", 409);
      }
      const checked: "captured" | "unresolved" = validCapture && (attempt.captured_at == null
        ? attempt.provider_payment_id == null : attempt.provider_payment_id === captured[0].id)
        ? "captured" : "unresolved";
      const finalOutcome = conflict || (validCapture &&
        attempt.provider_payment_id != null && attempt.provider_payment_id !== captured[0].id)
        ? "conflict" : checked;
      await recordAudit(client, { operation: "finish", runId: initial.runId, orderId, token: initial.token,
        outcome: finalOutcome, checked, orderStatus, paymentStatuses, providerOrderId: external?.id ?? null });
      // Razorpay has no live payment for this order, so an abandoned checkout can give its stock back.
      if (finalOutcome === "unresolved" && payments.every((payment) => payment.status === "failed") &&
          attempt.captured_at == null && attempt.provider_payment_id == null &&
          attempt.checkout_signature_verified_at == null) {
        const held = await client.query(
          `SELECT id FROM inventory_reservations WHERE order_id = $1 AND payment_attempt_id = $2
           AND status = 'active' AND expires_at <= clock_timestamp() - interval '5 minutes'`, [orderId, initial.id],
        );
        if (held.rows.length === 1) {
          await expireOrderReservationInTransaction(client, orderId, held.rows[0].id as string,
            { providerConfirmedUnpaid: true });
        }
      }
      const released = await client.query(
        `DELETE FROM payment_reconciliation_claims
         WHERE order_id = $1 AND token = $2 AND expires_at > clock_timestamp() RETURNING order_id`,
        [orderId, initial.token],
      );
      if (!released.rows.length) throw new OrderValidationError("Payment reconciliation lease expired. Retry.", 409);
      return { outcome: checked, providerOrderId: external?.id ?? null,
        payments: payments.map((payment) => ({ id: payment.id, status: payment.status,
          amount: payment.amount, currency: payment.currency })) };
    });
    return { outcome: result.outcome, providerOrderId: result.providerOrderId, payments: result.payments };
  } catch (error) {
    if (error instanceof RazorpayConflict) outcome = "conflict";
    if (outcome !== "conflict") outcome = "failed";
    await checkoutTransaction(pool, async (client) => {
      const active = await client.query(
        `SELECT 1 FROM payment_reconciliation_claims
         WHERE order_id = $1 AND token = $2 AND expires_at > clock_timestamp() FOR UPDATE`,
        [orderId, initial.token],
      );
      if (!active.rows.length) return;
      await recordAudit(client, { operation: "finish", runId: initial.runId, orderId, token: initial.token,
        outcome, checked: null, orderStatus, paymentStatuses, providerOrderId: null });
      const released = await client.query(
        `DELETE FROM payment_reconciliation_claims
         WHERE order_id = $1 AND token = $2 AND expires_at > clock_timestamp() RETURNING order_id`,
        [orderId, initial.token],
      );
      if (!released.rows.length) throw new OrderValidationError("Payment reconciliation lease expired. Retry.", 409);
    });
    throw error;
  }
}

export async function reconcilePayment(
  pool: CheckoutPool, orderId: string, adminId: string, provider: RazorpayReconciliationProvider,
) {
  const result = await checkPayment(pool, orderId, { adminId }, provider);
  if (!result) throw new OrderValidationError("No unique Razorpay initiation is available for this order.", 409);
  return result;
}

export async function reconcilePaymentAutomatically(
  pool: CheckoutPool, orderId: string, provider: RazorpayReconciliationProvider,
) {
  return checkPayment(pool, orderId, { system: true }, provider);
}
