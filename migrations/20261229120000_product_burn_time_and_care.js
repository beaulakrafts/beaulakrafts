// Optional product details: burn time in hours and care instructions. Empty means the
// product page leaves them out. The shop's login can already save every product column.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.products
  ADD COLUMN burn_time_hours integer CHECK (burn_time_hours BETWEEN 1 AND 500),
  ADD COLUMN care_instructions text CHECK (char_length(care_instructions) <= 1000);
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.products
  DROP COLUMN care_instructions,
  DROP COLUMN burn_time_hours;
  `);
};
