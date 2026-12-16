// Creates Razorpay webhook inbox, order history, and refunds.
exports.up = (pgm) => {
  pgm.sql(String.raw`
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


  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TABLE IF EXISTS refunds;
DROP TABLE IF EXISTS order_status_history;
DROP TABLE IF EXISTS payment_webhook_events;
  `);
};
