// Lets products carry a seasonal tag such as "christmas", and keeps a photo
// chosen for a seasonal banner from being deleted while it is in use.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.products
  ADD COLUMN tags text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT products_tags_check CHECK (cardinality(tags) <= 10);
GRANT INSERT, DELETE ON public.website_content_media TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE INSERT, DELETE ON public.website_content_media FROM beaulakrafts_app;
ALTER TABLE public.products
  DROP CONSTRAINT products_tags_check,
  DROP COLUMN tags;
  `);
};
