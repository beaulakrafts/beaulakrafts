// Lets the admin rename a saved photo.
exports.up = (pgm) => {
  pgm.sql("GRANT UPDATE (original_filename) ON public.media_assets TO beaulakrafts_app;");
};

exports.down = (pgm) => {
  pgm.sql("REVOKE UPDATE (original_filename) ON public.media_assets FROM beaulakrafts_app;");
};
