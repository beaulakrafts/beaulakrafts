// Creates products, image gallery, and main-image enforcement.
exports.up = (pgm) => {
  pgm.sql(String.raw`
-- Catalog
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  name text NOT NULL,
  sku text NOT NULL,
  description text,
  unit text NOT NULL
    CHECK (unit IN ('Piece', 'Set', 'Box', 'Pair', 'Pack', 'Dozen', 'Other')),
  product_price numeric(12, 2) NOT NULL CHECK (product_price >= 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  minimum_order_quantity integer NOT NULL DEFAULT 1
    CHECK (minimum_order_quantity >= 1),
  product_weight numeric(10, 3),
  product_weight_unit text,
  length numeric(10, 2),
  width numeric(10, 2),
  height numeric(10, 2),
  dimension_unit text,
  publication_status text NOT NULL DEFAULT 'draft'
    CHECK (publication_status IN ('draft', 'published')),
  sales_status text NOT NULL DEFAULT 'available'
    CHECK (sales_status IN ('available', 'discontinued')),
  seo_title text,
  seo_slug text,
  seo_description text,
  main_image_id uuid,
  created_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(name) <> ''),
  CHECK (btrim(sku) <> ''),
  CHECK (
    (product_weight IS NULL AND product_weight_unit IS NULL)
    OR
    (product_weight IS NOT NULL AND product_weight > 0
      AND product_weight_unit IS NOT NULL
      AND product_weight_unit IN ('g', 'kg'))
  ),
  CHECK (
    (length IS NULL AND width IS NULL AND height IS NULL AND dimension_unit IS NULL)
    OR
    (length IS NOT NULL AND length > 0
      AND width IS NOT NULL AND width > 0
      AND height IS NOT NULL AND height > 0
      AND dimension_unit IS NOT NULL
      AND dimension_unit IN ('mm', 'cm', 'in'))
  ),
  CHECK (seo_slug IS NULL OR seo_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
CREATE UNIQUE INDEX products_sku_ci_uq ON products (lower(btrim(sku)));
CREATE UNIQUE INDEX products_seo_slug_ci_uq
  ON products (lower(seo_slug)) WHERE seo_slug IS NOT NULL;
CREATE INDEX products_category_idx ON products (category_id);
CREATE INDEX products_publication_sales_idx
  ON products (publication_status, sales_status);
CREATE INDEX products_updated_idx ON products (updated_at DESC);
CREATE INDEX products_created_by_idx ON products (created_by);
CREATE INDEX products_updated_by_idx ON products (updated_by);

CREATE TABLE product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  media_asset_id uuid NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  alt_text text,
  display_order integer NOT NULL CHECK (display_order >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, id),
  CONSTRAINT product_images_order_uq
    UNIQUE (product_id, display_order) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX product_images_asset_idx ON product_images (media_asset_id);

ALTER TABLE products
  ADD CONSTRAINT products_main_image_belongs_to_product_fk
  FOREIGN KEY (id, main_image_id)
  REFERENCES product_images (product_id, id)
  DEFERRABLE INITIALLY DEFERRED;

-- Enforces one selected image whenever a product has images. The composite
-- foreign key above also guarantees that the selected image belongs to it.
-- Gallery moves validate both affected products, without checking an unchanged
-- product ID twice for the same row event.
CREATE FUNCTION enforce_product_main_image() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  old_product_id uuid;
  new_product_id uuid;
  target_product_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    IF TG_OP <> 'INSERT' THEN
      old_product_id := OLD.id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      new_product_id := NEW.id;
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      old_product_id := OLD.product_id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      new_product_id := NEW.product_id;
    END IF;
  END IF;

  FOR target_product_id IN
    SELECT DISTINCT affected_product_id
    FROM unnest(ARRAY[old_product_id, new_product_id])
      AS affected(affected_product_id)
    WHERE affected_product_id IS NOT NULL
  LOOP
    IF EXISTS (SELECT 1 FROM products WHERE id = target_product_id)
       AND EXISTS (
         SELECT 1 FROM product_images WHERE product_id = target_product_id
       )
       AND NOT EXISTS (
         SELECT 1
         FROM products
         WHERE id = target_product_id AND main_image_id IS NOT NULL
       )
    THEN
      RAISE EXCEPTION 'A product with images must designate a main image';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER products_main_image_required
AFTER INSERT OR UPDATE ON products
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_product_main_image();

CREATE CONSTRAINT TRIGGER product_images_main_image_required
AFTER INSERT OR UPDATE OR DELETE ON product_images
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_product_main_image();


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TRIGGER IF EXISTS product_images_main_image_required ON product_images;
DROP TRIGGER IF EXISTS products_main_image_required ON products;
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_main_image_belongs_to_product_fk;
DROP TABLE IF EXISTS product_images;
DROP TABLE IF EXISTS products;
DROP FUNCTION IF EXISTS enforce_product_main_image();
  `);
};
