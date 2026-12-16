import { checkoutTransaction, type CheckoutPool } from "./checkout-transaction.ts";
import { expireOrderReservationInTransaction } from "./order-fulfilment-core.ts";
import { OrderValidationError } from "./order-validation.ts";

// Each candidate is claimed by locking its order first, matching fulfilment.
export async function runCheckoutExpiryBatch(pool: CheckoutPool, limit = 50) {
  let processed = 0;
  let released = 0;
  let failed = 0;
  for (let i = 0; i < limit; i++) {
    const result = await checkoutTransaction(pool, async (client) => {
      const candidates = await client.query(
        `SELECT o.id AS order_id, r.id AS reservation_id
         FROM orders o
         JOIN inventory_reservations r ON r.order_id = o.id
         LEFT JOIN checkout_expiry_failures f ON f.reservation_id = r.id
         WHERE r.status = 'active' AND r.expires_at <= clock_timestamp()
           AND r.payment_attempt_id IS NOT NULL AND o.paid_at IS NULL
           AND o.status IN ('pending_shipping', 'pending_payment', 'payment_failed', 'expired_payment')
           AND (f.next_retry_at IS NULL OR f.next_retry_at <= clock_timestamp())
         ORDER BY f.last_failed_at NULLS FIRST, r.expires_at, r.id
         LIMIT 1 FOR UPDATE OF o SKIP LOCKED`,
      );
      if (!candidates.rows.length) return null;
      const { order_id: orderId, reservation_id: reservationId } = candidates.rows[0];
      await client.query("SAVEPOINT expire_reservation");
      try {
        const outcome = await expireOrderReservationInTransaction(client, orderId as string, reservationId as string);
        await client.query("DELETE FROM checkout_expiry_failures WHERE reservation_id = $1", [reservationId]);
        return { released: outcome.released, failed: false };
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT expire_reservation");
        const code = error instanceof OrderValidationError ? "conflict" :
          error && typeof error === "object" && "code" in error &&
          typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code) ? error.code : "unknown";
        await client.query(
          `INSERT INTO checkout_expiry_failures
             (reservation_id, attempts, last_failed_at, next_retry_at, error_code)
           VALUES ($1, 1, clock_timestamp(), clock_timestamp() + interval '5 minutes', $2)
           ON CONFLICT (reservation_id) DO UPDATE
           SET attempts = checkout_expiry_failures.attempts + 1,
               last_failed_at = clock_timestamp(), next_retry_at = clock_timestamp() + interval '5 minutes',
               error_code = EXCLUDED.error_code`,
          [reservationId, code],
        );
        return { released: false, failed: true };
      }
    });
    if (!result) break;
    processed++;
    if (result.released) released++;
    if (result.failed) failed++;
  }
  return { processed, released, failed };
}
