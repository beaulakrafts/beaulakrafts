// Creates guest orders, snapshots, payment attempts, and reviews.
exports.up = (pgm) => {
  pgm.sql(String.raw`
-- Guest orders preserve contact, address, product, price, and customisation
-- snapshots. Customer-account tables are deliberately omitted at launch.
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN (
      'pending_payment', 'payment_failed', 'expired_payment',
      'manual_payment_review', 'paid', 'processing', 'partially_shipped',
      'shipped', 'delivered', 'cancelled', 'refund_pending',
      'partially_refunded', 'refunded'
    )),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  contact_name text NOT NULL,
  contact_email text NOT NULL,
  contact_phone_e164 text NOT NULL,
  items_subtotal numeric(12, 2) NOT NULL CHECK (items_subtotal >= 0),
  shipping_amount numeric(12, 2) NOT NULL DEFAULT 0 CHECK (shipping_amount >= 0),
  total_amount numeric(12, 2) NOT NULL CHECK (total_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  placed_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  cancelled_at timestamptz,
  archived_at timestamptz,
  archived_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  CHECK (btrim(order_number) <> ''),
  CHECK (btrim(contact_name) <> ''),
  CHECK (btrim(contact_email) <> ''),
  CHECK (btrim(contact_phone_e164) <> ''),
  CHECK (total_amount = items_subtotal + shipping_amount)
);
CREATE INDEX orders_status_created_idx ON orders (status, created_at DESC);
CREATE INDEX orders_contact_email_ci_idx ON orders (lower(contact_email));
CREATE INDEX orders_unarchived_status_created_idx
  ON orders (status, created_at DESC) WHERE archived_at IS NULL;

CREATE TABLE order_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  address_type text NOT NULL CHECK (address_type IN ('shipping', 'billing')),
  recipient_name text NOT NULL,
  phone_e164 text NOT NULL,
  email text,
  address_line_1 text NOT NULL,
  address_line_2 text,
  locality text,
  city text NOT NULL,
  state_or_union_territory text NOT NULL,
  postal_code text NOT NULL,
  country_code text NOT NULL DEFAULT 'IN' CHECK (country_code = 'IN'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, address_type),
  CHECK (btrim(recipient_name) <> ''),
  CHECK (btrim(phone_e164) <> ''),
  CHECK (btrim(address_line_1) <> ''),
  CHECK (btrim(city) <> ''),
  CHECK (btrim(state_or_union_territory) <> ''),
  CHECK (postal_code ~ '^[0-9]{6}$')
);

CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  product_id uuid REFERENCES products(id) ON DELETE RESTRICT,
  bulk_pricing_tier_id uuid
    REFERENCES bulk_pricing_tiers(id) ON DELETE RESTRICT,
  product_name_snapshot text NOT NULL,
  sku_snapshot text NOT NULL,
  unit_snapshot text NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 1),
  pricing_source text NOT NULL
    CHECK (pricing_source IN ('product_price', 'bulk_tier')),
  unit_price_snapshot numeric(12, 2) NOT NULL
    CHECK (unit_price_snapshot >= 0),
  line_total_snapshot numeric(14, 2) NOT NULL
    CHECK (line_total_snapshot >= 0),
  bulk_tier_snapshot jsonb,
  product_snapshot jsonb NOT NULL
    CHECK (jsonb_typeof(product_snapshot) = 'object'),
  customisation_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(customisation_snapshot) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(product_name_snapshot) <> ''),
  CHECK (btrim(sku_snapshot) <> ''),
  CHECK (line_total_snapshot = quantity * unit_price_snapshot),
  CHECK (
    (pricing_source = 'product_price'
      AND bulk_pricing_tier_id IS NULL
      AND bulk_tier_snapshot IS NULL)
    OR
    (pricing_source = 'bulk_tier'
      AND bulk_pricing_tier_id IS NOT NULL
      AND bulk_tier_snapshot IS NOT NULL
      AND jsonb_typeof(bulk_tier_snapshot) = 'object')
  ),
  UNIQUE (order_id, id, product_id)
);
CREATE INDEX order_items_order_idx ON order_items (order_id);
CREATE INDEX order_items_product_idx ON order_items (product_id);
CREATE INDEX order_items_bulk_tier_idx ON order_items (bulk_pricing_tier_id);

-- Razorpay only. Provider secrets and card credentials are never stored here.
CREATE TABLE payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  provider text NOT NULL DEFAULT 'razorpay' CHECK (provider = 'razorpay'),
  provider_order_id text UNIQUE,
  provider_payment_id text UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN (
      'created', 'authorized', 'captured', 'failed', 'expired',
      'manual_review', 'refund_pending', 'partially_refunded', 'refunded'
    )),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  checkout_signature_verified_at timestamptz,
  captured_at timestamptz,
  manual_review_reason text,
  failure_code text,
  failure_description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (provider_order_id IS NULL OR btrim(provider_order_id) <> ''),
  CHECK (provider_payment_id IS NULL OR btrim(provider_payment_id) <> ''),
  CHECK (btrim(idempotency_key) <> ''),
  CHECK (
    status NOT IN (
      'captured', 'manual_review', 'refund_pending',
      'partially_refunded', 'refunded'
    )
    OR captured_at IS NOT NULL
  ),
  UNIQUE (id, order_id)
);
CREATE INDEX payment_attempts_order_created_idx
  ON payment_attempts (order_id, created_at DESC);

CREATE TABLE manual_payment_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  payment_attempt_id uuid NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending', 'fulfill_selected', 'refund_pending',
      'resolved_fulfilled', 'resolved_refunded'
    )),
  reason text NOT NULL,
  reviewed_by uuid REFERENCES admin_users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(reason) <> ''),
  CHECK (
    (status = 'pending'
      AND reviewed_by IS NULL AND reviewed_at IS NULL AND resolved_at IS NULL)
    OR
    (status IN ('fulfill_selected', 'refund_pending')
      AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL
      AND resolved_at IS NULL)
    OR
    (status IN ('resolved_fulfilled', 'resolved_refunded')
      AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL
      AND resolved_at IS NOT NULL)
  ),
  FOREIGN KEY (payment_attempt_id, order_id)
    REFERENCES payment_attempts(id, order_id) ON DELETE RESTRICT
);
CREATE INDEX manual_payment_reviews_status_idx
  ON manual_payment_reviews (status, created_at);


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE IF EXISTS manual_payment_reviews;
DROP TABLE IF EXISTS payment_attempts;
DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS order_addresses;
DROP TABLE IF EXISTS orders;
  `);
};
