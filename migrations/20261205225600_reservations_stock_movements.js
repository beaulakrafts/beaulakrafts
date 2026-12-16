// Creates reservations, reservation items, and stock movements.
exports.up = (pgm) => {
  pgm.sql(String.raw`
-- One active reservation per order; expired/failed attempts may be retried
-- with a new reservation. The application sets expires_at to created_at + 15m.
CREATE TABLE inventory_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  payment_attempt_id uuid UNIQUE,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'confirmed', 'released', 'expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  resolved_at timestamptz,
  CHECK (expires_at > created_at),
  CHECK (
    (status = 'active' AND resolved_at IS NULL)
    OR
    (status <> 'active' AND resolved_at IS NOT NULL)
  ),
  UNIQUE (id, order_id),
  FOREIGN KEY (payment_attempt_id, order_id)
    REFERENCES payment_attempts(id, order_id)
    DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX inventory_reservations_one_active_per_order_uq
  ON inventory_reservations (order_id) WHERE status = 'active';
CREATE INDEX inventory_reservations_expiry_idx
  ON inventory_reservations (expires_at) WHERE status = 'active';
CREATE INDEX inventory_reservations_order_idx
  ON inventory_reservations (order_id, created_at DESC);

CREATE TABLE inventory_reservation_items (
  reservation_id uuid NOT NULL,
  order_id uuid NOT NULL,
  order_item_id uuid NOT NULL,
  location_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 1),
  PRIMARY KEY (reservation_id, order_item_id),
  UNIQUE (reservation_id, location_id, product_id),
  FOREIGN KEY (reservation_id, order_id)
    REFERENCES inventory_reservations(id, order_id) ON DELETE CASCADE,
  FOREIGN KEY (order_id, order_item_id, product_id)
    REFERENCES order_items(order_id, id, product_id) ON DELETE RESTRICT,
  UNIQUE (reservation_id, order_id, order_item_id, location_id, product_id),
  FOREIGN KEY (location_id, product_id)
    REFERENCES inventory_balances(location_id, product_id) ON DELETE RESTRICT
);
CREATE INDEX inventory_reservation_items_stock_idx
  ON inventory_reservation_items (location_id, product_id);
CREATE INDEX inventory_reservation_items_order_item_idx
  ON inventory_reservation_items (order_item_id);
CREATE INDEX inventory_reservation_items_order_item_fk_idx
  ON inventory_reservation_items (order_id, order_item_id, product_id);

CREATE TABLE inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL,
  product_id uuid NOT NULL,
  movement_type text NOT NULL
    CHECK (movement_type IN (
      'receipt', 'adjustment', 'order_deduction', 'return', 'correction'
    )),
  quantity_delta integer NOT NULL CHECK (quantity_delta <> 0),
  quantity_after integer NOT NULL CHECK (quantity_after >= 0),
  order_id uuid REFERENCES orders(id) ON DELETE RESTRICT,
  order_item_id uuid,
  reservation_id uuid,
  idempotency_key text NOT NULL UNIQUE,
  reason text,
  created_by uuid REFERENCES admin_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(idempotency_key) <> ''),
  CHECK (order_item_id IS NULL OR order_id IS NOT NULL),
  CHECK (
    reservation_id IS NULL
    OR (order_id IS NOT NULL AND order_item_id IS NOT NULL)
  ),
  FOREIGN KEY (order_id, order_item_id, product_id)
    REFERENCES order_items(order_id, id, product_id) ON DELETE RESTRICT,
  FOREIGN KEY (
    reservation_id, order_id, order_item_id, location_id, product_id
  )
    REFERENCES inventory_reservation_items(
      reservation_id, order_id, order_item_id, location_id, product_id
    ) ON DELETE RESTRICT,
  FOREIGN KEY (location_id, product_id)
    REFERENCES inventory_balances(location_id, product_id) ON DELETE RESTRICT
);
CREATE INDEX inventory_movements_product_time_idx
  ON inventory_movements (product_id, created_at DESC);
CREATE INDEX inventory_movements_location_time_idx
  ON inventory_movements (location_id, created_at DESC);
CREATE INDEX inventory_movements_order_item_idx
  ON inventory_movements (order_id, order_item_id, product_id);
CREATE INDEX inventory_movements_reservation_item_idx
  ON inventory_movements (
    reservation_id, order_id, order_item_id, location_id, product_id
  );
CREATE INDEX inventory_movements_location_product_idx
  ON inventory_movements (location_id, product_id);


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE IF EXISTS inventory_movements;
DROP TABLE IF EXISTS inventory_reservation_items;
DROP TABLE IF EXISTS inventory_reservations;
  `);
};
