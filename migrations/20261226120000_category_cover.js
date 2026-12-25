// Lets each category have its own cover photo, chosen from the Images library,
// for the category cards on the home page. A photo used as a cover can't be
// deleted from Images while it is chosen.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.categories
  ADD COLUMN cover_media_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT;
CREATE INDEX categories_cover_media_idx ON public.categories (cover_media_id);
GRANT UPDATE (cover_media_id) ON public.categories TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (cover_media_id) ON public.categories FROM beaulakrafts_app;
ALTER TABLE public.categories DROP COLUMN cover_media_id;
  `);
};
