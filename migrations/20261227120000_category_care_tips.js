// Lets each category have care tips, one per line, shown on the product pages
// of its products. Empty means the product pages show no care tips.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.categories
  ADD COLUMN care_tips text CHECK (char_length(care_tips) <= 1000);
GRANT UPDATE (care_tips) ON public.categories TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (care_tips) ON public.categories FROM beaulakrafts_app;
ALTER TABLE public.categories DROP COLUMN care_tips;
  `);
};
