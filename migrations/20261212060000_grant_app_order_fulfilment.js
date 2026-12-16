// Lets the runtime role run order fulfilment workflows: stock reservation and
// release, shipments and tracking, payment review and refund recording.
// Every grant is column-limited or append-only; nothing grants DELETE, and
// immutable terms (amounts, identifiers, snapshots) stay unwritable.
exports.up = (pgm) => {
  pgm.sql(String.raw`
-- Stock reservation, deduction and release.
GRANT SELECT ON public.inventory_reservations, public.inventory_reservation_items
  TO beaulakrafts_app;
GRANT INSERT (order_id, status, expires_at)
  ON public.inventory_reservations TO beaulakrafts_app;
GRANT UPDATE (status, resolved_at)
  ON public.inventory_reservations TO beaulakrafts_app;
GRANT INSERT ON public.inventory_reservation_items TO beaulakrafts_app;
GRANT UPDATE (quantity_reserved) ON public.inventory_balances TO beaulakrafts_app;

-- Shipments and manually entered tracking events (events are append-only).
GRANT SELECT ON public.shipment_tracking_events TO beaulakrafts_app;
GRANT INSERT (order_id, carrier_name, tracking_number, tracking_url, status, shipped_at)
  ON public.shipments TO beaulakrafts_app;
GRANT UPDATE (carrier_name, tracking_number, tracking_url, status, shipped_at,
              delivered_at, updated_at)
  ON public.shipments TO beaulakrafts_app;
GRANT INSERT (shipment_id, provider_event_id, event_code, description, location,
              occurred_at)
  ON public.shipment_tracking_events TO beaulakrafts_app;

-- Payment review decisions.
GRANT SELECT ON public.manual_payment_reviews TO beaulakrafts_app;
GRANT UPDATE (status, reviewed_by, reviewed_at, resolved_at, updated_at)
  ON public.manual_payment_reviews TO beaulakrafts_app;
GRANT UPDATE (status, updated_at) ON public.payment_attempts TO beaulakrafts_app;
GRANT UPDATE (paid_at) ON public.orders TO beaulakrafts_app;

-- Refund records only; no provider call is made by the application.
GRANT SELECT ON public.refunds TO beaulakrafts_app;
GRANT INSERT (payment_attempt_id, idempotency_key, amount, reason, requested_by)
  ON public.refunds TO beaulakrafts_app;
GRANT UPDATE (provider_refund_id, status, processed_at)
  ON public.refunds TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (provider_refund_id, status, processed_at)
  ON public.refunds FROM beaulakrafts_app;
REVOKE INSERT (payment_attempt_id, idempotency_key, amount, reason, requested_by)
  ON public.refunds FROM beaulakrafts_app;
REVOKE SELECT ON public.refunds FROM beaulakrafts_app;

REVOKE UPDATE (paid_at) ON public.orders FROM beaulakrafts_app;
REVOKE UPDATE (status, updated_at) ON public.payment_attempts FROM beaulakrafts_app;
REVOKE UPDATE (status, reviewed_by, reviewed_at, resolved_at, updated_at)
  ON public.manual_payment_reviews FROM beaulakrafts_app;
REVOKE SELECT ON public.manual_payment_reviews FROM beaulakrafts_app;

REVOKE INSERT (shipment_id, provider_event_id, event_code, description, location,
               occurred_at)
  ON public.shipment_tracking_events FROM beaulakrafts_app;
REVOKE UPDATE (carrier_name, tracking_number, tracking_url, status, shipped_at,
               delivered_at, updated_at)
  ON public.shipments FROM beaulakrafts_app;
REVOKE INSERT (order_id, carrier_name, tracking_number, tracking_url, status, shipped_at)
  ON public.shipments FROM beaulakrafts_app;
REVOKE SELECT ON public.shipment_tracking_events FROM beaulakrafts_app;

REVOKE UPDATE (quantity_reserved) ON public.inventory_balances FROM beaulakrafts_app;
REVOKE INSERT ON public.inventory_reservation_items FROM beaulakrafts_app;
REVOKE UPDATE (status, resolved_at) ON public.inventory_reservations FROM beaulakrafts_app;
REVOKE INSERT (order_id, status, expires_at)
  ON public.inventory_reservations FROM beaulakrafts_app;
REVOKE SELECT ON public.inventory_reservations, public.inventory_reservation_items
  FROM beaulakrafts_app;
  `);
};
