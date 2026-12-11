// Creates website content management tables.
exports.up = (pgm) => {
  pgm.sql(String.raw`
-- Optional CMS data. Structured content is validated by the application.
CREATE TABLE website_content (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  title text,
  slug text,
  content jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(content) = 'object'),
  publication_status text NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'published')),
  seo_title text,
  seo_description text,
  updated_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  CHECK (btrim(content_key) <> ''),
  CHECK (btrim(content_type) <> '')
);
CREATE UNIQUE INDEX website_content_slug_ci_uq
  ON website_content (lower(slug)) WHERE slug IS NOT NULL;
CREATE INDEX website_content_status_updated_idx
  ON website_content (publication_status, updated_at DESC);

CREATE TABLE website_content_media (
  website_content_id uuid NOT NULL
    REFERENCES website_content(id) ON DELETE CASCADE,
  media_asset_id uuid NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  slot_key text NOT NULL,
  display_order integer NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  PRIMARY KEY (website_content_id, slot_key, display_order),
  CHECK (btrim(slot_key) <> '')
);
CREATE INDEX website_content_media_asset_idx
  ON website_content_media (media_asset_id);


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE IF EXISTS website_content_media;
DROP TABLE IF EXISTS website_content;
  `);
};
