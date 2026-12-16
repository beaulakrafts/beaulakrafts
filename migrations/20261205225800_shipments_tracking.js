// Creates shipments and courier tracking.
exports.up = (pgm) => {
  pgm.sql(String.raw`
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


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE IF EXISTS shipment_tracking_events;
DROP TABLE IF EXISTS shipments;
  `);
};
