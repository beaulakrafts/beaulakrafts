// Lets the application role manage website content and store settings.
exports.up = (pgm) => {
  pgm.sql(String.raw`
GRANT INSERT ON public.website_content TO beaulakrafts_app;
GRANT UPDATE (title, content, publication_status, updated_by, updated_at, published_at)
  ON public.website_content TO beaulakrafts_app;
GRANT SELECT, INSERT ON public.store_settings TO beaulakrafts_app;
GRANT UPDATE (value, updated_by, updated_at)
  ON public.store_settings TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (value, updated_by, updated_at)
  ON public.store_settings FROM beaulakrafts_app;
REVOKE SELECT, INSERT ON public.store_settings FROM beaulakrafts_app;
REVOKE UPDATE (title, content, publication_status, updated_by, updated_at, published_at)
  ON public.website_content FROM beaulakrafts_app;
REVOKE INSERT ON public.website_content FROM beaulakrafts_app;
  `);
};
