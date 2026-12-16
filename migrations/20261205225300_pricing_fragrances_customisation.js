// Creates bulk pricing, fragrances, and customisation.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE bulk_pricing_tiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  minimum_quantity integer NOT NULL CHECK (minimum_quantity >= 1),
  maximum_quantity integer,
  unit_price numeric(12, 2) NOT NULL CHECK (unit_price >= 0),
  inclusive_quantity_range int8range GENERATED ALWAYS AS (
    int8range(minimum_quantity::bigint, maximum_quantity::bigint, '[]')
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (maximum_quantity IS NULL OR maximum_quantity >= minimum_quantity),
  CONSTRAINT bulk_pricing_tiers_no_overlap
    EXCLUDE USING gist (
      product_id WITH =,
      inclusive_quantity_range WITH &&
    )
);
CREATE INDEX bulk_pricing_tiers_product_idx
  ON bulk_pricing_tiers (product_id, minimum_quantity);

-- A finite tier must include at least one quantity that can be ordered.
CREATE FUNCTION enforce_bulk_tier_minimum_order() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_product_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    target_product_id := COALESCE(NEW.id, OLD.id);
  ELSE
    target_product_id := COALESCE(NEW.product_id, OLD.product_id);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM bulk_pricing_tiers AS tier
    JOIN products AS product ON product.id = tier.product_id
    WHERE tier.product_id = target_product_id
      AND tier.maximum_quantity IS NOT NULL
      AND tier.maximum_quantity < product.minimum_order_quantity
  ) THEN
    RAISE EXCEPTION 'A bulk tier must include an orderable quantity';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER products_bulk_tier_minimum_order
AFTER INSERT OR UPDATE ON products
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_bulk_tier_minimum_order();

CREATE CONSTRAINT TRIGGER bulk_tiers_minimum_order
AFTER INSERT OR UPDATE ON bulk_pricing_tiers
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_bulk_tier_minimum_order();

CREATE TABLE fragrances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(name) <> '')
);
CREATE UNIQUE INDEX fragrances_name_ci_uq
  ON fragrances (lower(btrim(name)));

CREATE TABLE product_fragrances (
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  fragrance_id uuid NOT NULL REFERENCES fragrances(id) ON DELETE RESTRICT,
  display_order integer NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  PRIMARY KEY (product_id, fragrance_id),
  UNIQUE (product_id, display_order)
);
CREATE INDEX product_fragrances_fragrance_idx
  ON product_fragrances (fragrance_id);

CREATE TABLE product_customisation_options (
  product_id uuid PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  fragrance boolean NOT NULL DEFAULT false,
  colour boolean NOT NULL DEFAULT false,
  personalised_labels boolean NOT NULL DEFAULT false,
  packaging boolean NOT NULL DEFAULT false,
  custom_quantities boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE IF EXISTS product_customisation_options;
DROP TABLE IF EXISTS product_fragrances;
DROP TABLE IF EXISTS fragrances;
DROP TRIGGER IF EXISTS products_bulk_tier_minimum_order ON products;
DROP TRIGGER IF EXISTS bulk_tiers_minimum_order ON bulk_pricing_tiers;
DROP TABLE IF EXISTS bulk_pricing_tiers;
DROP FUNCTION IF EXISTS enforce_bulk_tier_minimum_order();
  `);
};
