// Lets the owner choose the order products appear in the shop.
// Products that were never placed stay at 0: they come first, newest first.
exports.up = (pgm) => {
  pgm.sql("ALTER TABLE public.products ADD COLUMN sort_order integer NOT NULL DEFAULT 0;");
};

exports.down = (pgm) => {
  pgm.sql("ALTER TABLE public.products DROP COLUMN sort_order;");
};
