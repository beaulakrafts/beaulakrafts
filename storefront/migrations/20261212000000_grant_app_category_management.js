// Lets the runtime role manage existing categories without deleting them.
exports.up = (pgm) => {
  pgm.sql(String.raw`
GRANT INSERT ON public.categories TO beaulakrafts_app;
GRANT UPDATE (name, slug, description, is_active, sort_order, updated_at)
  ON public.categories TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (name, slug, description, is_active, sort_order, updated_at)
  ON public.categories FROM beaulakrafts_app;
REVOKE INSERT ON public.categories FROM beaulakrafts_app;
  `);
};
