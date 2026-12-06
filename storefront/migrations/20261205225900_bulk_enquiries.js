// Creates bulk enquiries and their product snapshots.
exports.up = (pgm) => {
  pgm.sql(String.raw`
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


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE IF EXISTS bulk_enquiry_items;
DROP TABLE IF EXISTS bulk_enquiries;
  `);
};
