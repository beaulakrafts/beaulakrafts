// Keeps each photo's untouched original in storage that is never shown.
// object_key stays the public copy (at most 1600px, WebP, no hidden details).
// protection_version marks photos already processed, so running the
// existing-photo script twice changes nothing.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.media_assets
  ADD COLUMN original_object_key text,
  ADD COLUMN protection_version smallint NOT NULL DEFAULT 0,
  ADD CONSTRAINT media_assets_original_key_check CHECK (original_object_key IS NULL OR btrim(original_object_key) <> '');
GRANT UPDATE (original_object_key, protection_version)
  ON public.media_assets TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (original_object_key, protection_version)
  ON public.media_assets FROM beaulakrafts_app;
ALTER TABLE public.media_assets
  DROP COLUMN protection_version,
  DROP COLUMN original_object_key;
  `);
};
