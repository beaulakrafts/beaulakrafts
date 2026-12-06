// Creates inventory locations, balances, and availability view.
exports.up = (pgm) => {
  pgm.sql(String.raw`
-- Inventory: quantities are tracked at a location, not on products.
CREATE TABLE inventory_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(code) <> ''),
  CHECK (btrim(name) <> '')
);
CREATE UNIQUE INDEX inventory_locations_one_default_uq
  ON inventory_locations (is_default) WHERE is_default;

CREATE TABLE inventory_balances (
  location_id uuid NOT NULL REFERENCES inventory_locations(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity_on_hand integer NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  quantity_reserved integer NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, product_id),
  CHECK (quantity_reserved <= quantity_on_hand)
);
CREATE INDEX inventory_balances_product_idx ON inventory_balances (product_id);

CREATE VIEW product_availability AS
SELECT
  product.id AS product_id,
  product.publication_status,
  product.sales_status,
  COALESCE(
    SUM(
      CASE
        WHEN location.id IS NOT NULL
        THEN balance.quantity_on_hand - balance.quantity_reserved
        ELSE 0
      END
    ),
    0
  )::bigint AS available_quantity,
  CASE
    WHEN product.sales_status = 'discontinued' THEN 'discontinued'
    WHEN product.publication_status = 'draft' THEN 'draft'
    WHEN COALESCE(
      SUM(
        CASE
          WHEN location.id IS NOT NULL
          THEN balance.quantity_on_hand - balance.quantity_reserved
          ELSE 0
        END
      ),
      0
    ) <= 0 THEN 'out_of_stock'
    ELSE 'active'
  END AS catalog_status
FROM products AS product
LEFT JOIN inventory_balances AS balance ON balance.product_id = product.id
LEFT JOIN inventory_locations AS location
  ON location.id = balance.location_id AND location.is_active
GROUP BY product.id, product.publication_status, product.sales_status;


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP VIEW IF EXISTS product_availability;
DROP TABLE IF EXISTS inventory_balances;
DROP TABLE IF EXISTS inventory_locations;
  `);
};
