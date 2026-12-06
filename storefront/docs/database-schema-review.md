# BeaulaKrafts PostgreSQL Schema — Review Draft

**Status:** Proposed schema for review only. This document is not a migration.
No connection to Neon was made, and no SQL was executed.

## Design summary

- PostgreSQL on Neon; UUID primary keys; `timestamptz` audit times.
- INR only at launch, with no GST/tax columns or calculations.
- Razorpay prepaid payments only. There is no COD payment method.
- Guest checkout is the launch flow. Guest contact details and immutable
  address snapshots are stored on orders; customer account/auth tables are
  deferred.
- Products have one category and no variants or subcategories.
- Product weight and dimensions are optional. A provided weight includes `g`
  or `kg`; provided dimensions include all of L × W × H and a unit.
- Product images reference object metadata in Cloudflare R2; image bytes are
  never stored in PostgreSQL.
- A product's `main_image_id` designates one of its images. A deferred
  constraint trigger requires a main image whenever images exist.
- Bulk tier endpoints are inclusive; `NULL` maximum means no upper limit.
  PostgreSQL exclusion constraints prevent overlapping tiers per product.
- Inventory is held at one location initially. On-hand stock, reserved stock,
  append-only movements, and temporary reservations are separate concepts.
- Publication, sales enablement, and stock availability are separate. Stock
  availability is derived from balances and active reservations.
- Order items and addresses preserve snapshots so later catalog or address
  edits do not rewrite order history. Orders and financial history are
  cancelled/archived, not deleted.
- A capture received after its reservation is expired or released enters
  manual payment review; it is neither fulfilled nor refunded automatically.
- `minimum_order_quantity` is non-null and defaults to `1`; checkout enforces
  the product minimum and database constraints reject bulk tiers that end
  below it.
- Categories are UUID-backed records administered through the category
  module; there are no subcategories or customer-account tables at launch.

## ER diagram

```mermaid
erDiagram
  ADMIN_USERS ||--o{ ADMIN_IDENTITIES : authenticates
  ADMIN_USERS ||--o{ ADMIN_USER_ROLES : assigned
  ADMIN_ROLES ||--o{ ADMIN_USER_ROLES : grants
  ADMIN_ROLES ||--o{ ADMIN_ROLE_PERMISSIONS : contains
  ADMIN_PERMISSIONS ||--o{ ADMIN_ROLE_PERMISSIONS : grants

  CATEGORIES ||--o{ PRODUCTS : categorizes
  PRODUCTS ||--o{ BULK_PRICING_TIERS : prices
  PRODUCTS ||--o{ PRODUCT_IMAGES : has
  MEDIA_ASSETS ||--o{ PRODUCT_IMAGES : references
  PRODUCT_IMAGES ||--o| PRODUCTS : "selected as main image"
  PRODUCTS ||--o{ PRODUCT_FRAGRANCES : offers
  FRAGRANCES ||--o{ PRODUCT_FRAGRANCES : listed
  PRODUCTS ||--|| PRODUCT_CUSTOMISATION_OPTIONS : enables

  INVENTORY_LOCATIONS ||--o{ INVENTORY_BALANCES : holds
  PRODUCTS ||--o{ INVENTORY_BALANCES : counted
  INVENTORY_LOCATIONS ||--o{ INVENTORY_MOVEMENTS : records
  PRODUCTS ||--o{ INVENTORY_MOVEMENTS : moves
  ORDERS o|--o{ INVENTORY_MOVEMENTS : concerns
  ORDER_ITEMS o|--o{ INVENTORY_MOVEMENTS : item
  INVENTORY_RESERVATION_ITEMS o|--o{ INVENTORY_MOVEMENTS : allocation
  ORDERS ||--o{ INVENTORY_RESERVATIONS : reserves for
  PAYMENT_ATTEMPTS o|--o| INVENTORY_RESERVATIONS : associated with
  INVENTORY_RESERVATIONS ||--o{ INVENTORY_RESERVATION_ITEMS : contains
  PRODUCTS ||--o{ INVENTORY_RESERVATION_ITEMS : reserved
  INVENTORY_LOCATIONS ||--o{ INVENTORY_RESERVATION_ITEMS : from

  ORDERS ||--|{ ORDER_ITEMS : contains
  PRODUCTS o|--o{ ORDER_ITEMS : snapshot of
  ORDERS ||--|{ ORDER_ADDRESSES : snapshots
  ORDERS ||--o{ PAYMENT_ATTEMPTS : paid through
  PAYMENT_ATTEMPTS ||--o{ PAYMENT_WEBHOOK_EVENTS : updated by
  PAYMENT_ATTEMPTS ||--o| MANUAL_PAYMENT_REVIEWS : reviewed
  ORDERS ||--o{ ORDER_STATUS_HISTORY : transitions
  ADMIN_USERS o|--o{ ORDER_STATUS_HISTORY : records
  PAYMENT_WEBHOOK_EVENTS o|--o| ORDER_STATUS_HISTORY : caused
  PAYMENT_ATTEMPTS ||--o{ REFUNDS : refunded through
  ORDERS ||--o{ SHIPMENTS : ships
  SHIPMENTS ||--o{ SHIPMENT_TRACKING_EVENTS : tracks

  BULK_ENQUIRIES ||--o{ BULK_ENQUIRY_ITEMS : requests
  PRODUCTS o|--o{ BULK_ENQUIRY_ITEMS : concerns

  ADMIN_USERS ||--o{ WEBSITE_CONTENT : edits
  WEBSITE_CONTENT ||--o{ WEBSITE_CONTENT_MEDIA : displays
  MEDIA_ASSETS ||--o{ WEBSITE_CONTENT_MEDIA : references
```

`PRODUCT_IMAGES ||--o| PRODUCTS` denotes the optional product pointer to one
main image; the separate product-to-images relationship represents the full
gallery. Inventory movements may reference an order, order item, and
reservation allocation; composite foreign keys require all supplied
references to identify the same order and product. A bulk-enquiry item may
retain an optional product relation, but always has its own required product
name snapshot.

## Proposed PostgreSQL DDL

The following is a complete review proposal, not a ready-to-run migration.
Names and checks should be approved before generating a migration. It uses
`gen_random_uuid()` and the `btree_gist` extension. The latter is needed for
the bulk-tier exclusion constraint and must be confirmed as available to the
Neon project role.

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Admin identities and authorization
CREATE TABLE admin_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  display_name text NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled')),
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(email) <> ''),
  CHECK (btrim(display_name) <> '')
);
CREATE UNIQUE INDEX admin_users_email_ci_uq ON admin_users (lower(btrim(email)));

CREATE TABLE admin_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  identity_provider text NOT NULL,
  provider_subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (identity_provider, provider_subject)
);
CREATE INDEX admin_identities_user_idx ON admin_identities (admin_user_id);

CREATE TABLE admin_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_key text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(role_key) <> ''),
  CHECK (btrim(name) <> '')
);

CREATE TABLE admin_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  permission_key text NOT NULL UNIQUE,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(permission_key) <> '')
);

CREATE TABLE admin_user_roles (
  admin_user_id uuid NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES admin_roles(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (admin_user_id, role_id)
);
CREATE INDEX admin_user_roles_role_idx ON admin_user_roles (role_id);

CREATE TABLE admin_role_permissions (
  role_id uuid NOT NULL REFERENCES admin_roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES admin_permissions(id) ON DELETE RESTRICT,
  PRIMARY KEY (role_id, permission_id)
);
CREATE INDEX admin_role_permissions_permission_idx
  ON admin_role_permissions (permission_id);

-- Categories and R2 object metadata
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(name) <> ''),
  CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
CREATE UNIQUE INDEX categories_name_ci_uq ON categories (lower(btrim(name)));
CREATE UNIQUE INDEX categories_slug_ci_uq ON categories (lower(slug));

CREATE TABLE media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_provider text NOT NULL DEFAULT 'cloudflare_r2'
    CHECK (storage_provider = 'cloudflare_r2'),
  bucket_name text NOT NULL,
  object_key text NOT NULL,
  original_filename text,
  content_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  checksum_sha256 text,
  uploaded_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (storage_provider, bucket_name, object_key),
  CHECK (btrim(bucket_name) <> ''),
  CHECK (btrim(object_key) <> ''),
  CHECK (btrim(content_type) <> ''),
  CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[0-9a-fA-F]{64}$')
);
CREATE INDEX media_assets_uploader_idx ON media_assets (uploaded_by);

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

-- Verified webhook inbox supports idempotent processing and audit.
CREATE TABLE payment_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'razorpay' CHECK (provider = 'razorpay'),
  provider_event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  payment_attempt_id uuid
    REFERENCES payment_attempts(id) ON DELETE RESTRICT,
  signature_verified_at timestamptz,
  processing_status text NOT NULL DEFAULT 'received'
    CHECK (processing_status IN ('received', 'processed', 'failed', 'rejected')),
  payload jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  failure_code text,
  CHECK (btrim(provider_event_id) <> ''),
  CHECK (btrim(event_type) <> ''),
  CHECK (
    processing_status NOT IN ('processed', 'failed')
    OR signature_verified_at IS NOT NULL
  )
);
CREATE INDEX payment_webhook_events_pending_idx
  ON payment_webhook_events (received_at)
  WHERE processing_status = 'received' AND signature_verified_at IS NOT NULL;
CREATE INDEX payment_webhook_events_payment_idx
  ON payment_webhook_events (payment_attempt_id);

CREATE TABLE order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  previous_status text CHECK (previous_status IN (
    'pending_payment', 'payment_failed', 'expired_payment',
    'manual_payment_review', 'paid', 'processing', 'partially_shipped',
    'shipped', 'delivered', 'cancelled', 'refund_pending',
    'partially_refunded', 'refunded'
  )),
  new_status text NOT NULL CHECK (new_status IN (
    'pending_payment', 'payment_failed', 'expired_payment',
    'manual_payment_review', 'paid', 'processing', 'partially_shipped',
    'shipped', 'delivered', 'cancelled', 'refund_pending',
    'partially_refunded', 'refunded'
  )),
  transition_source text NOT NULL
    CHECK (transition_source IN (
      'checkout', 'payment_webhook', 'reservation_expiry',
      'admin', 'shipment_tracking', 'refund_webhook', 'system'
    )),
  admin_user_id uuid REFERENCES admin_users(id) ON DELETE RESTRICT,
  webhook_event_id uuid
    REFERENCES payment_webhook_events(id) ON DELETE RESTRICT,
  reason text,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (transition_source IN ('payment_webhook', 'refund_webhook')
      AND webhook_event_id IS NOT NULL AND admin_user_id IS NULL)
    OR
    (transition_source = 'admin'
      AND admin_user_id IS NOT NULL AND webhook_event_id IS NULL)
    OR
    (transition_source NOT IN ('payment_webhook', 'refund_webhook', 'admin')
      AND admin_user_id IS NULL AND webhook_event_id IS NULL)
  )
);
CREATE INDEX order_status_history_order_time_idx
  ON order_status_history (order_id, changed_at DESC);
CREATE UNIQUE INDEX order_status_history_webhook_uq
  ON order_status_history (webhook_event_id)
  WHERE webhook_event_id IS NOT NULL;
CREATE INDEX order_status_history_admin_idx
  ON order_status_history (admin_user_id, changed_at DESC)
  WHERE admin_user_id IS NOT NULL;

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_attempt_id uuid NOT NULL
    REFERENCES payment_attempts(id) ON DELETE RESTRICT,
  provider_refund_id text UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processed', 'failed')),
  reason text,
  requested_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  CHECK (btrim(idempotency_key) <> ''),
  CHECK (status <> 'processed' OR processed_at IS NOT NULL)
);
CREATE INDEX refunds_payment_created_idx
  ON refunds (payment_attempt_id, created_at DESC);

-- Shipping snapshots and courier tracking; no COD fields.
CREATE TABLE shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  carrier_name text NOT NULL,
  tracking_number text,
  tracking_url text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending', 'label_created', 'shipped', 'in_transit',
      'out_for_delivery', 'delivered', 'exception', 'cancelled'
    )),
  shipped_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(carrier_name) <> '')
);
CREATE INDEX shipments_order_idx ON shipments (order_id);
CREATE UNIQUE INDEX shipments_carrier_tracking_uq
  ON shipments (lower(carrier_name), tracking_number)
  WHERE tracking_number IS NOT NULL;

CREATE TABLE shipment_tracking_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES shipments(id) ON DELETE RESTRICT,
  provider_event_id text,
  event_code text,
  description text NOT NULL,
  location text,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(description) <> '')
);
CREATE UNIQUE INDEX shipment_tracking_provider_event_uq
  ON shipment_tracking_events (shipment_id, provider_event_id)
  WHERE provider_event_id IS NOT NULL;
CREATE INDEX shipment_tracking_events_timeline_idx
  ON shipment_tracking_events (shipment_id, occurred_at DESC);

-- Bulk enquiries are separate from paid orders.
CREATE TABLE bulk_enquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_name text NOT NULL,
  email text NOT NULL,
  phone_e164 text,
  company_name text,
  message text,
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'in_review', 'contacted', 'closed')),
  assigned_to uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CHECK (btrim(contact_name) <> ''),
  CHECK (btrim(email) <> '')
);
CREATE INDEX bulk_enquiries_status_created_idx
  ON bulk_enquiries (status, created_at DESC);
CREATE INDEX bulk_enquiries_assignee_idx ON bulk_enquiries (assigned_to);

CREATE TABLE bulk_enquiry_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bulk_enquiry_id uuid NOT NULL
    REFERENCES bulk_enquiries(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  product_name_snapshot text NOT NULL
    CHECK (btrim(product_name_snapshot) <> ''),
  requested_quantity integer CHECK (requested_quantity >= 1),
  message text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bulk_enquiry_items_enquiry_idx
  ON bulk_enquiry_items (bulk_enquiry_id);
CREATE INDEX bulk_enquiry_items_product_idx
  ON bulk_enquiry_items (product_id);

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

-- Protect order history. Status and archive fields remain updateable, while
-- financial/contact snapshots and child snapshots cannot be rewritten.
CREATE FUNCTION protect_order_record() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Orders are retained; cancel or archive instead';
  END IF;

  IF ROW(
    NEW.order_number, NEW.currency, NEW.contact_name, NEW.contact_email,
    NEW.contact_phone_e164, NEW.items_subtotal, NEW.shipping_amount,
    NEW.total_amount, NEW.created_at, NEW.placed_at
  ) IS DISTINCT FROM ROW(
    OLD.order_number, OLD.currency, OLD.contact_name, OLD.contact_email,
    OLD.contact_phone_e164, OLD.items_subtotal, OLD.shipping_amount,
    OLD.total_amount, OLD.created_at, OLD.placed_at
  ) THEN
    RAISE EXCEPTION 'Order financial and contact snapshots are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER orders_preserve_history
BEFORE UPDATE OR DELETE ON orders
FOR EACH ROW EXECUTE FUNCTION protect_order_record();

CREATE FUNCTION reject_immutable_record_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Historical records are immutable';
  RETURN NULL;
END;
$$;
CREATE TRIGGER order_items_immutable
BEFORE UPDATE OR DELETE ON order_items
FOR EACH ROW EXECUTE FUNCTION reject_immutable_record_mutation();
CREATE TRIGGER order_addresses_immutable
BEFORE UPDATE OR DELETE ON order_addresses
FOR EACH ROW EXECUTE FUNCTION reject_immutable_record_mutation();

CREATE FUNCTION reject_history_delete() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% records are retained and cannot be deleted', TG_TABLE_NAME;
  RETURN NULL;
END;
$$;
CREATE FUNCTION protect_payment_attempt_record() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment attempts are retained and cannot be deleted';
  END IF;
  IF ROW(
    NEW.order_id, NEW.provider, NEW.idempotency_key, NEW.amount,
    NEW.currency, NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.order_id, OLD.provider, OLD.idempotency_key, OLD.amount,
    OLD.currency, OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Payment attempt terms are immutable';
  END IF;
  IF (OLD.provider_order_id IS NOT NULL
      AND NEW.provider_order_id IS DISTINCT FROM OLD.provider_order_id)
    OR (OLD.provider_payment_id IS NOT NULL
      AND NEW.provider_payment_id IS DISTINCT FROM OLD.provider_payment_id) THEN
    RAISE EXCEPTION 'Assigned Razorpay identifiers are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER payment_attempts_preserve_history
BEFORE UPDATE OR DELETE ON payment_attempts
FOR EACH ROW EXECUTE FUNCTION protect_payment_attempt_record();
CREATE TRIGGER manual_payment_reviews_no_delete
BEFORE DELETE ON manual_payment_reviews
FOR EACH ROW EXECUTE FUNCTION reject_history_delete();
CREATE TRIGGER inventory_reservations_no_delete
BEFORE DELETE ON inventory_reservations
FOR EACH ROW EXECUTE FUNCTION reject_history_delete();
CREATE TRIGGER inventory_movements_append_only
BEFORE UPDATE OR DELETE ON inventory_movements
FOR EACH ROW EXECUTE FUNCTION reject_immutable_record_mutation();
CREATE FUNCTION protect_payment_webhook_event() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Verified webhook events are retained';
  END IF;
  IF ROW(
    NEW.provider, NEW.provider_event_id, NEW.event_type,
    NEW.payment_attempt_id, NEW.signature_verified_at, NEW.payload,
    NEW.received_at
  ) IS DISTINCT FROM ROW(
    OLD.provider, OLD.provider_event_id, OLD.event_type,
    OLD.payment_attempt_id, OLD.signature_verified_at, OLD.payload,
    OLD.received_at
  ) THEN
    RAISE EXCEPTION 'Webhook identity and payload are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER payment_webhook_events_preserve_history
BEFORE UPDATE OR DELETE ON payment_webhook_events
FOR EACH ROW EXECUTE FUNCTION protect_payment_webhook_event();
CREATE TRIGGER order_status_history_append_only
BEFORE UPDATE OR DELETE ON order_status_history
FOR EACH ROW EXECUTE FUNCTION reject_immutable_record_mutation();
CREATE TRIGGER inventory_reservation_items_immutable
BEFORE UPDATE OR DELETE ON inventory_reservation_items
FOR EACH ROW EXECUTE FUNCTION reject_immutable_record_mutation();
CREATE FUNCTION protect_refund_record() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Refund records are retained and cannot be deleted';
  END IF;
  IF ROW(
    NEW.payment_attempt_id, NEW.idempotency_key, NEW.amount,
    NEW.currency, NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.payment_attempt_id, OLD.idempotency_key, OLD.amount,
    OLD.currency, OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Refund terms are immutable';
  END IF;
  IF OLD.provider_refund_id IS NOT NULL
      AND NEW.provider_refund_id IS DISTINCT FROM OLD.provider_refund_id THEN
    RAISE EXCEPTION 'Assigned Razorpay refund identifiers are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER refunds_preserve_history
BEFORE UPDATE OR DELETE ON refunds
FOR EACH ROW EXECUTE FUNCTION protect_refund_record();
CREATE TRIGGER shipments_no_delete
BEFORE DELETE ON shipments
FOR EACH ROW EXECUTE FUNCTION reject_history_delete();
CREATE TRIGGER shipment_tracking_events_append_only
BEFORE UPDATE OR DELETE ON shipment_tracking_events
FOR EACH ROW EXECUTE FUNCTION reject_immutable_record_mutation();
```

## Relationships and operational rules

### Product catalog and media

- `products.category_id` points directly to `categories`; there is no
  subcategory table or parent-category relationship.
- `product_price` is the stored Product Price in INR. The current UI property
  is named `retailPrice`; map that property to `product_price` at the API
  boundary. Do not create MRP, cost-price, tax, shipping-weight, or packaging
  dimension columns.
- R2 stores image bytes. `media_assets` stores only bucket/object identifiers
  and file metadata; `product_images` provides per-product gallery order and
  alt text. The application should upload objects first and clean up orphaned
  objects if the database transaction fails.
- `products.main_image_id` is the single source of truth for the main image.
  The deferred composite FK ensures membership; the deferred trigger rejects a
  product with images but no main image at transaction commit. Gallery
  reorders should be performed in a transaction because display order is
  unique per product.
- Fragrances are global names with case-insensitive uniqueness. A product can
  have zero or more fragrance names through `product_fragrances`; no scent
  families, notes, strength, or fragrance-type tables/columns are included.
- `product_customisation_options` maps directly to the five current booleans:
  fragrance, colour, personalised labels, packaging customisation, and custom
  quantities. The `packaging` option is only a customer customisation toggle;
  it does not introduce packaging dimensions or shipping data.

### Pricing, currency, and product status

- Prices use `numeric(12,2)`; quantities use integers. All product, order,
  payment, and refund currency values are constrained to `INR`.
- A bulk tier applies to its inclusive minimum and maximum quantity. A `NULL`
  maximum is unbounded. The generated `int8range` canonicalizes inclusive
  integer ranges; the GiST exclusion constraint blocks overlaps for a product.
- Every order quantity must be at least `minimum_order_quantity`. A finite
  tier must not end below that minimum; a tier may start below it if it also
  covers valid order quantities. Checkout still validates the requested
  quantity and selects no more than one matching tier.
- At checkout, select at most one tier matching the requested quantity;
  otherwise use `product_price`. Persist the chosen unit price, pricing source,
  product snapshot, and tier snapshot on `order_items`.
- There are deliberately no tax/GST, MRP, cost-price, discount, coupon, or
  promotion fields. Discounts should be added only after the business rules
  are confirmed.
- `publication_status` and `sales_status` are separate. `Draft` maps to
  unpublished; `Active` maps to published and enabled for sale.
  `Out of Stock` is derived when available quantity is zero and is not stored
  in either column. `Discontinued` maps to disabled for sale and may remain
  published or unpublished. The `product_availability` view derives the
  catalog-facing state from publication, sales enablement, and
  `quantity_on_hand - quantity_reserved` at active locations. There is no
  low-stock threshold.

### Inventory and 15-minute reservations

- Create one active/default `inventory_locations` row for launch. Each product
  gets an `inventory_balances` row for that location. The current form's
  `stockQuantity` maps to `quantity_on_hand`, not to a product column.
- Every change to on-hand stock updates `inventory_balances` and inserts an
  `inventory_movements` row in the same database transaction. Movements are
  append-only; corrections are new signed rows, not edits to history.
- When a movement references an order item, its composite FK requires the
  `order_id` and `product_id` to match that item. When it references a
  reservation, a second composite FK requires the same reservation allocation,
  order, item, location, and product. The associated composite indexes support
  these FK lookups.
- Reservations change `quantity_reserved`, not `quantity_on_hand`. A new
  checkout transaction locks affected balance rows in a deterministic order,
  checks `quantity_on_hand - quantity_reserved`, increments reserved amounts,
  writes reservation items, and creates the order/payment attempt.
- `expires_at` must be set to exactly 15 minutes after reservation creation by
  the server. An expiry worker releases active reservations with
  `expires_at <= now()` using row locks and `SKIP LOCKED`; failed-payment events
  release them immediately. Both paths decrement `quantity_reserved` and
  transition the reservation atomically; the corresponding payment attempt
  and order become `expired`/`expired_payment` or `failed`/`payment_failed`,
  with an order-status-history row in the same transaction.
- A verified successful capture with an active, unexpired reservation locks
  the payment, order, reservation, and affected balances. It decrements both
  on-hand and reserved quantities, records one idempotent negative stock
  movement per item, marks the reservation confirmed, and advances the order
  in one transaction.
- Reservation release/expiry does not change on-hand stock and therefore does
  not create an on-hand movement. Reservation rows provide the reservation
  audit trail.
- `quantity_reserved` must equal the sum of active reservation items for the
  location/product. Keep it synchronized transactionally and provide a
  reconciliation check; a `CHECK` constraint cannot enforce this cross-table
  aggregate.

### Bulk enquiries

- Bulk enquiry items always store a non-empty product-name snapshot at
  creation. Their `product_id` is optional and uses `ON DELETE SET NULL`, so
  removing a catalog product does not invalidate the historical enquiry.

### Orders, addresses, payments, and refunds

- Launch orders are guest orders; the schema has no customer profile,
  authentication, saved-address, or order-to-customer relation. Contact
  details and immutable shipping/billing address snapshots are stored
  directly on the order. Future accounts can be introduced in a later
  migration with an optional order link; the snapshots remain authoritative.
- The checkout transaction stores exactly one shipping address and, if
  required, one billing address in `order_addresses`. A deferred/service-level
  invariant should require the shipping snapshot before checkout is committed.
- `order_items` retains name, SKU, unit, quantity, chosen price, line total,
  product details, bulk tier, and customer customisation as snapshots.
  Historical rows remain meaningful if a product is renamed, repriced,
  discontinued, or removed from sale. Referenced products and pricing tiers
  cannot be physically deleted. The order and its child snapshots cannot be
  deleted or rewritten; cancel and archive orders instead. Financial
  records and status history are retained.
- Create an order, immutable snapshots, a `pending_payment` order state, a
  payment attempt, and a 15-minute stock reservation in a transaction.
  Initially `payment_attempts.provider_order_id` is `NULL`. Create the
  Razorpay order server-side and set its provider ID after successful
  creation; the local attempt's idempotency key prevents duplicate local
  attempts, and the unique provider-ID constraint applies when non-null.
  Do not assume Razorpay supports a particular idempotency header; reconcile
  an ambiguous provider timeout before retrying order creation.
  Provider-call failures must release the reservation and record a failed
  attempt/order transition.
- The browser success callback is not proof of payment. Verify the Razorpay
  payment signature server-side and independently verify webhook signatures
  against the unmodified raw request body using a server-side secret. Never
  store provider secrets in these tables or expose them to the browser.
- Insert each verified webhook event using its unique provider event ID, then
  process it transactionally and idempotently. Lock the payment, order,
  reservation, and affected balances; validate provider order ID, payment ID,
  amount, and INR currency. Use unique provider payment IDs, movement
  idempotency keys, and the unique manual-review/payment relation to prevent
  duplicate effects. Do not let an older/out-of-order webhook downgrade a
  later committed state.
- If Razorpay reports a successful capture after the associated reservation
  has expired or been released, record the capture as `manual_review`, move
  the order to `manual_payment_review`, and insert one pending
  `manual_payment_reviews` row. Do not deduct stock, fulfil, or initiate a
  refund automatically. An admin must inspect available stock and explicitly
  choose fulfilment or a refund. Fulfilment requires a transactionally
  validated stock deduction and movement; refund requires an explicit admin
  refund request. A duplicate webhook must not create another review or
  repeat either action.
- Order states and their allowed transitions are:

  | Current state | Allowed next state(s) | Transition authority |
  | --- | --- | --- |
  | `pending_payment` | `payment_failed`, `expired_payment`, `paid`, `manual_payment_review`, `cancelled` | Verified payment webhook/reservation worker; admin may cancel |
  | `payment_failed`, `expired_payment` | `pending_payment` (new attempt), `manual_payment_review`, `cancelled` | Checkout retry, verified late-capture webhook, or admin |
  | `manual_payment_review` | `paid`, `refund_pending` | Explicit admin decision after stock review |
  | `paid` | `processing`, `refund_pending`, `cancelled` | Admin; a paid cancellation must also follow refund rules |
  | `processing` | `partially_shipped`, `shipped`, `refund_pending`, `cancelled` | Admin/shipment workflow |
  | `partially_shipped` | `shipped`, `delivered`, `refund_pending` | Shipment workflow or admin |
  | `shipped` | `delivered`, `refund_pending` | Shipment workflow or admin |
  | `delivered` | `refund_pending` | Admin refund request |
  | `cancelled` | `refund_pending` | Admin refund request |
  | `refund_pending` | prior eligible state (`manual_payment_review`, `paid`, `processing`, `partially_shipped`, `shipped`, `delivered`, or `cancelled`), `partially_refunded`, `refunded` | Verified refund result; admin resolves failed refund |
  | `partially_refunded` | `refund_pending`, `refunded` | Admin refund request and verified refund webhook |
  | `refunded` | — | Terminal |

  `order_status_history` records the previous/new states, timestamp, source,
  and relevant admin or verified webhook. Persist the state change and history
  row atomically. Enforce the transition graph in the transaction/service
  layer; the status `CHECK` only restricts values.
- Payment attempts progress from `created` to `authorized`, `captured`,
  `failed`, or `expired` as verified provider results arrive. A successful
  capture with a released/expired reservation instead becomes `manual_review`;
  this state still records a captured payment (`captured_at` is set). Admin
  may move it to `captured` after choosing fulfilment, or to `refund_pending`
  after choosing a refund. Captured/partially refunded payments may move
  through `refund_pending` and return to their prior paid state on a verified
  failed refund, or advance to `partially_refunded`/`refunded` on verified
  success. Payment and refund webhooks are authoritative for provider
  outcomes; admin actions initiate a refund but do not claim it succeeded.
- Refunds are separate rows because one payment can have multiple/partial
  refunds. Lock the payment while checking that aggregate successful refunds
  do not exceed the captured amount. Enforce that cross-row limit in the
  refund transaction, not with a row-level `CHECK`. Only verified Razorpay
  outcomes mark a refund processed; idempotency keys and provider refund IDs
  prevent duplicate requests/results.
- Shipment records and tracking events are independent of payment and order
  snapshots. They support manual courier updates initially and later courier
  integrations.

## Consistency with the current Product Management TypeScript model

The inspected `product-types.ts` currently defines:

- `name`, `sku`, `description`, free-text `category`, `unit`
  (`Piece`, `Set`, `Box`, `Pair`, `Pack`, `Dozen`, `Other`);
- `retailPrice` as a string, product stock and minimum order quantity as
  strings, bulk tiers as string min/max/unit-price values;
- image IDs, preview URLs, browser `File` values, and a main image ID;
- optional weight with `g`/`kg`; optional L/W/H with `mm`/`cm`/`in`;
- fragrance-name array; five customisation booleans; `Draft`, `Active`,
  `Out of Stock`, `Discontinued`; and three SEO fields.

The database mapping is mostly direct, with important integration changes:

1. **Category is currently free text in the UI but a UUID FK in the schema.**
   Product creation must select an existing category managed through the
   admin category module. Update the form/API integration to submit and
   validate the category UUID; do not silently create categories from product
   form text. The database has no subcategory relation.
2. **The UI's `retailPrice` property maps to DB `product_price`.** Convert
   validated numeric strings into numeric parameters server-side; do not
   rename the visible label back to Retail Price.
3. **Stock is not stored on `products`.** The UI's `stockQuantity` maps to the
   one-location balance's on-hand value. Reserved stock remains separate.
4. **Image `File` and `previewUrl` are browser-only.** Upload the file to R2,
   persist a `media_assets` row and product-image relation, and keep only
   object metadata in PostgreSQL.
5. **The four-value `ProductStatus` type combines distinct database states.**
   Map `Draft` to unpublished; `Active` to published and enabled for sale;
   derive `Out of Stock` from inventory instead of persisting it; and map
   `Discontinued` to disabled for sale while retaining an appropriate
   published/unpublished value. The current form/API must not write stock
   availability as an independent product status.
6. **Enforce optional measurement pairing in both form and API.** Weight
   value and `g`/`kg` unit must be both empty or both supplied; a supplied
   weight must be positive. Dimensions must be either all empty (including
   unit) or all supplied with positive L/W/H and a `mm`/`cm`/`in` unit.
   The existing preview only shows dimensions when all three values exist;
   validation must reject partial dimensions rather than merely hiding them.
7. **Minimum order quantity is persisted with a default.** Map an omitted or
   blank form value to integer `1`; the API/database value is non-null and at
   least one. Validate each checkout quantity against it, and reject bulk
   pricing tiers whose finite maximum is below the MOQ. A tier may start below
   the MOQ if it covers valid quantities.
8. The TypeScript form uses string values for numeric inputs; the database
   should receive typed numbers only after server-side validation. Bulk tier
   validation already rejects overlapping/invalid ranges in the UI, but the
   database exclusion constraint remains authoritative for concurrent writes.

No material/composition, subcategory, MRP, cost, low-stock, shipping-weight,
packaging-dimension, scent-family, scent-note, scent-strength, or
fragrance-type fields are present in this proposal.

## Important constraints and indexes

The DDL defines the following key protections:

- Case-insensitive unique category names, category slugs, SKU, SEO slug,
  fragrance names, admin email, and product media object location. Guest
  order contact email is indexed case-insensitively but is not unique.
- Foreign keys for every ownership/link table, with deletion rules that
  preserve order, address, payment, refund, inventory, and status history;
  orders, payment attempts, refunds, webhook events, and immutable snapshots
  are not physically deletable.
- `numeric(12,2)` money, non-negative quantity/price checks, INR-only
  currency checks, India-only order-address country, and six-digit
  Indian PIN validation.
- Exactly one designated main image when a gallery is non-empty.
- Non-overlapping per-product bulk tiers using a GiST exclusion constraint.
- Unique active reservation per order, one default inventory location,
  unique provider payment/refund/webhook identifiers, and movement idempotency
  keys.
- Composite foreign keys keep inventory movement order, order-item, product,
  and reservation-allocation references consistent. Related child-side
  indexes are included for those composite lookups.
- Indexes for category/product lookup, product publication and sales state,
  stock, reservation expiry, order history, payment attempts, pending webhooks,
  refunds, shipments, tracking timelines, enquiries, and admin role joins.

The database cannot enforce every cross-table invariant with ordinary
`CHECK` constraints. Reservation balance updates, refund caps, order/payment
state transitions, required shipping-address presence, and Razorpay
amount/signature verification must be enforced in server-side transactions.
Consider deferred constraint triggers for required shipping snapshots if
orders can be written outside the checkout service.

## Unresolved business and implementation decisions

1. **Shipping charges and serviceability:** flat/rate-zone pricing, free
   shipping thresholds, courier selection, delivery estimates, and PIN-code
   serviceability are not defined. The proposed order currently snapshots one
   shipping amount; no GST is added.
2. **Discounts/promotions:** none are confirmed. Confirm whether launch needs
   coupons or discounts before adding order discount fields or pricing rules.
3. **Product status integration:** the business mapping is defined above, but
    the existing four-value form must map `Draft`, `Active`, `Out of Stock`, and
    `Discontinued` to publication, sales enablement, and derived stock state
    without persisting availability as an independent status.
4. **Measurement and MOQ integration:** the database rules are defined above;
    the form/API must enforce weight/unit pairing, complete dimensions,
    positive measurements, MOQ defaulting, and order/tier validation.
5. **Category governance:** confirm whether categories may be renamed or
    deactivated and whether products may be reassigned. Category records are
    UUID-backed and managed through the category module; the product form
    currently accepts free text.
6. **Admin authentication and roles:** select an authentication provider,
   initial bootstrap admin process, exact permissions, and audit-log needs.
   This schema does not secure `/admin` or implement authentication.
7. **Inventory location setup:** identify the first location and opening-stock
    process. The schema supports one active default location initially but
    does not assume its name or stock values.
8. **Razorpay retention/reconciliation:** decide retention for webhook payloads
    (which can contain personal data), payment retry policy, reconciliation
    schedule, and refund approval rules. Keep only the payload fields needed
    for audit and processing.
9. **Bulk enquiries:** decide required contact fields, expected response SLA,
    quote validity, and whether accepted enquiries become standard orders.
10. **Website content:** decide which homepage/story/footer sections need
    database editing at launch. Static sections can remain in the application;
    no fabricated social posts are represented here.
11. **Order numbering and address rules:** choose the customer-facing order
    number format and whether a separate billing address is required.
12. **Late-capture retry edge case:** decide how to handle a separate, newer
    active reservation/payment attempt if an older attempt captures after its
    own reservation was released. The late capture itself remains manual-review
    only; the rule for releasing or retaining the newer reservation is not
    specified.
13. **Main image and R2 lifecycle:** confirm upload constraints, public/private
    access strategy, deletion/retention policy, and whether media assets may be
    shared across products.

## Launch scope: potentially unnecessary tables/features

- **Potentially defer:** `website_content` and `website_content_media` if the
  launch site remains code-managed; and `admin_identities`/granular
  permissions if the chosen auth and admin roles are not ready. Admin
  authentication still must be implemented separately before exposing an
  operational admin. Customer accounts and their identity tables are
  deliberately deferred; guest checkout does not depend on them.
- **Keep for launch if the confirmed flows launch:** payment attempts,
  verified webhook inbox, reservations, movements, order snapshots, and
  refunds are important to prepaid checkout correctness and auditability.
  Shipments are needed once orders ship, though courier API integration can
  wait. Bulk enquiry tables are only needed if the contact/enquiry flow is
  persisted at launch.
- **Do not add absent requirements:** product variants, subcategories, scent
  families, taxes/GST, COD, MRP/cost, low-stock thresholds, product materials,
  shipping weight, packaging dimensions, promotions, or loyalty tables.

## Proposed next steps

1. Resolve the remaining business decisions above and complete the noted
   product-form/API integration changes before implementation.
2. Review this DDL and confirm the `btree_gist` extension is acceptable.
3. Convert the approved sections into ordered `node-pg-migrate` migrations.
4. Review the generated migration files before any database connection or
   apply command. Do not run `npm run db:migrate:up` without explicit approval;
   it creates `public.pgmigrations` even when no schema migration is pending.
