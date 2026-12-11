// Lets the runtime role view orders and record audited admin status changes.
// Orders may only change status, updated_at and cancelled_at; history is append-only.
exports.up = (pgm) => {
  pgm.sql(String.raw`
GRANT SELECT ON
  public.orders,
  public.order_items,
  public.order_addresses,
  public.payment_attempts,
  public.shipments,
  public.order_status_history
TO beaulakrafts_app;
GRANT INSERT ON public.order_status_history TO beaulakrafts_app;
GRANT UPDATE (status, updated_at, cancelled_at)
  ON public.orders TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (status, updated_at, cancelled_at)
  ON public.orders FROM beaulakrafts_app;
REVOKE INSERT ON public.order_status_history FROM beaulakrafts_app;
REVOKE SELECT ON
  public.orders,
  public.order_items,
  public.order_addresses,
  public.payment_attempts,
  public.shipments,
  public.order_status_history
FROM beaulakrafts_app;
  `);
};
