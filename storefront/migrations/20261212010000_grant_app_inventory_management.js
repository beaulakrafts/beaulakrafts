// Lets the runtime role view stock and record admin stock adjustments.
// Balances may only change quantity_on_hand; movements are append-only.
exports.up = (pgm) => {
  pgm.sql(String.raw`
GRANT SELECT ON public.inventory_locations TO beaulakrafts_app;
GRANT SELECT, INSERT ON public.inventory_balances TO beaulakrafts_app;
GRANT UPDATE (quantity_on_hand, updated_at)
  ON public.inventory_balances TO beaulakrafts_app;
GRANT SELECT, INSERT ON public.inventory_movements TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE INSERT, SELECT ON public.inventory_movements FROM beaulakrafts_app;
REVOKE UPDATE (quantity_on_hand, updated_at)
  ON public.inventory_balances FROM beaulakrafts_app;
REVOKE INSERT, SELECT ON public.inventory_balances FROM beaulakrafts_app;
REVOKE SELECT ON public.inventory_locations FROM beaulakrafts_app;
  `);
};
