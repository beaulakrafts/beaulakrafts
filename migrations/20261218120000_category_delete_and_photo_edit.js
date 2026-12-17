// Lets the admin delete an empty category and save an edited version of a photo.
// Products still hold on to their category, so one in use can never be deleted.
exports.up = (pgm) => {
  pgm.sql(String.raw`
GRANT DELETE ON public.categories TO beaulakrafts_app;
GRANT UPDATE (bucket_name, object_key, content_type, byte_size, checksum_sha256)
  ON public.media_assets TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (bucket_name, object_key, content_type, byte_size, checksum_sha256)
  ON public.media_assets FROM beaulakrafts_app;
REVOKE DELETE ON public.categories FROM beaulakrafts_app;
  `);
};
