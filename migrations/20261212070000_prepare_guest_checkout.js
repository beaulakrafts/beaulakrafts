// Prepares pending shipping amounts and checkout writes. No public checkout
// endpoint may use these changes until expiry, rate limiting and fulfilment
// compatibility are implemented and verified.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.orders
  ALTER COLUMN shipping_amount DROP NOT NULL,
  ALTER COLUMN total_amount DROP NOT NULL,
  DROP CONSTRAINT orders_status_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_status_check CHECK (status IN (
    'pending_shipping', 'pending_payment', 'payment_failed', 'expired_payment',
    'manual_payment_review', 'paid', 'processing', 'partially_shipped',
    'shipped', 'delivered', 'cancelled', 'refund_pending',
    'partially_refunded', 'refunded'
  )),
  ADD CONSTRAINT orders_shipping_quote_state_check CHECK (
    (shipping_amount IS NULL AND total_amount IS NULL
      AND status IN ('pending_shipping', 'payment_failed', 'expired_payment', 'cancelled'))
    OR
    (shipping_amount IS NOT NULL AND total_amount IS NOT NULL
      AND status <> 'pending_shipping'
      AND total_amount = items_subtotal + shipping_amount)
  );

ALTER TABLE public.payment_attempts
  ALTER COLUMN amount DROP NOT NULL,
  DROP CONSTRAINT payment_attempts_status_check;
ALTER TABLE public.payment_attempts
  ADD CONSTRAINT payment_attempts_status_check CHECK (status IN (
    'awaiting_shipping', 'created', 'authorized', 'captured', 'failed', 'expired',
    'manual_review', 'refund_pending', 'partially_refunded', 'refunded'
  )),
  ADD CONSTRAINT payment_attempts_shipping_quote_state_check CHECK (
    (amount IS NULL AND status IN ('awaiting_shipping', 'failed', 'expired')
      AND provider_order_id IS NULL AND provider_payment_id IS NULL
      AND checkout_signature_verified_at IS NULL AND captured_at IS NULL)
    OR
    (amount IS NOT NULL AND status <> 'awaiting_shipping')
  );

ALTER TABLE public.order_status_history
  DROP CONSTRAINT order_status_history_previous_status_check,
  DROP CONSTRAINT order_status_history_new_status_check;
ALTER TABLE public.order_status_history
  ADD CONSTRAINT order_status_history_previous_status_check CHECK (previous_status IN (
    'pending_shipping', 'pending_payment', 'payment_failed', 'expired_payment',
    'manual_payment_review', 'paid', 'processing', 'partially_shipped',
    'shipped', 'delivered', 'cancelled', 'refund_pending',
    'partially_refunded', 'refunded'
  )),
  ADD CONSTRAINT order_status_history_new_status_check CHECK (new_status IN (
    'pending_shipping', 'pending_payment', 'payment_failed', 'expired_payment',
    'manual_payment_review', 'paid', 'processing', 'partially_shipped',
    'shipped', 'delivered', 'cancelled', 'refund_pending',
    'partially_refunded', 'refunded'
  ));

-- A line may be allocated across locations. Existing movement foreign keys
-- continue to reference the unchanged five-column unique constraint.
ALTER TABLE public.inventory_reservation_items
  DROP CONSTRAINT inventory_reservation_items_pkey,
  ADD PRIMARY KEY (reservation_id, order_item_id, location_id);

CREATE OR REPLACE FUNCTION public.protect_order_record() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Orders are retained; cancel or archive instead';
  END IF;
  IF ROW(
    NEW.order_number, NEW.currency, NEW.contact_name, NEW.contact_email,
    NEW.contact_phone_e164, NEW.items_subtotal, NEW.created_at, NEW.placed_at
  ) IS DISTINCT FROM ROW(
    OLD.order_number, OLD.currency, OLD.contact_name, OLD.contact_email,
    OLD.contact_phone_e164, OLD.items_subtotal, OLD.created_at, OLD.placed_at
  ) THEN
    RAISE EXCEPTION 'Order financial and contact snapshots are immutable';
  END IF;
  IF ROW(NEW.shipping_amount, NEW.total_amount)
     IS DISTINCT FROM ROW(OLD.shipping_amount, OLD.total_amount)
     AND NOT (
       OLD.status = 'pending_shipping' AND NEW.status = 'pending_payment'
       AND OLD.shipping_amount IS NULL AND OLD.total_amount IS NULL
       AND NEW.shipping_amount IS NOT NULL AND NEW.total_amount IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Order shipping quote is immutable once recorded';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_payment_attempt_record() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment attempts are retained and cannot be deleted';
  END IF;
  IF ROW(
    NEW.order_id, NEW.provider, NEW.idempotency_key, NEW.currency, NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.order_id, OLD.provider, OLD.idempotency_key, OLD.currency, OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Payment attempt terms are immutable';
  END IF;
  IF NEW.amount IS DISTINCT FROM OLD.amount AND NOT (
    OLD.status = 'awaiting_shipping' AND NEW.status = 'created'
    AND OLD.amount IS NULL AND NEW.amount IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Payment attempt amount is immutable once recorded';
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

GRANT INSERT (order_number, status, contact_name, contact_email, contact_phone_e164,
              items_subtotal, shipping_amount, total_amount)
  ON public.orders TO beaulakrafts_app;
GRANT INSERT (order_id, address_type, recipient_name, phone_e164, email,
              address_line_1, address_line_2, city, state_or_union_territory, postal_code)
  ON public.order_addresses TO beaulakrafts_app;
GRANT INSERT (order_id, product_id, product_name_snapshot, sku_snapshot, unit_snapshot,
              quantity, pricing_source, unit_price_snapshot, line_total_snapshot,
              product_snapshot, customisation_snapshot)
  ON public.order_items TO beaulakrafts_app;
GRANT INSERT (order_id, idempotency_key, status, amount)
  ON public.payment_attempts TO beaulakrafts_app;
GRANT INSERT (payment_attempt_id)
  ON public.inventory_reservations TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.orders, public.payment_attempts, public.order_status_history,
  public.inventory_reservation_items IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.orders
    WHERE status = 'pending_shipping' OR shipping_amount IS NULL OR total_amount IS NULL
  ) OR EXISTS (
    SELECT 1 FROM public.payment_attempts WHERE status = 'awaiting_shipping' OR amount IS NULL
  ) OR EXISTS (
    SELECT 1 FROM public.order_status_history
    WHERE previous_status = 'pending_shipping' OR new_status = 'pending_shipping'
  ) OR EXISTS (
    SELECT 1 FROM public.inventory_reservation_items
    GROUP BY reservation_id, order_item_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot roll back guest checkout preparation while incompatible records exist';
  END IF;
END;
$$;

REVOKE INSERT (payment_attempt_id)
  ON public.inventory_reservations FROM beaulakrafts_app;
REVOKE INSERT (order_id, idempotency_key, status, amount)
  ON public.payment_attempts FROM beaulakrafts_app;
REVOKE INSERT (order_id, product_id, product_name_snapshot, sku_snapshot, unit_snapshot,
               quantity, pricing_source, unit_price_snapshot, line_total_snapshot,
               product_snapshot, customisation_snapshot)
  ON public.order_items FROM beaulakrafts_app;
REVOKE INSERT (order_id, address_type, recipient_name, phone_e164, email,
               address_line_1, address_line_2, city, state_or_union_territory, postal_code)
  ON public.order_addresses FROM beaulakrafts_app;
REVOKE INSERT (order_number, status, contact_name, contact_email, contact_phone_e164,
               items_subtotal, shipping_amount, total_amount)
  ON public.orders FROM beaulakrafts_app;

ALTER TABLE public.inventory_reservation_items
  DROP CONSTRAINT inventory_reservation_items_pkey,
  ADD PRIMARY KEY (reservation_id, order_item_id);

ALTER TABLE public.order_status_history
  DROP CONSTRAINT order_status_history_previous_status_check,
  DROP CONSTRAINT order_status_history_new_status_check;
ALTER TABLE public.order_status_history
  ADD CONSTRAINT order_status_history_previous_status_check CHECK (previous_status IN (
    'pending_payment', 'payment_failed', 'expired_payment', 'manual_payment_review',
    'paid', 'processing', 'partially_shipped', 'shipped', 'delivered', 'cancelled',
    'refund_pending', 'partially_refunded', 'refunded'
  )),
  ADD CONSTRAINT order_status_history_new_status_check CHECK (new_status IN (
    'pending_payment', 'payment_failed', 'expired_payment', 'manual_payment_review',
    'paid', 'processing', 'partially_shipped', 'shipped', 'delivered', 'cancelled',
    'refund_pending', 'partially_refunded', 'refunded'
  ));

ALTER TABLE public.payment_attempts
  DROP CONSTRAINT payment_attempts_shipping_quote_state_check,
  DROP CONSTRAINT payment_attempts_status_check,
  ALTER COLUMN amount SET NOT NULL;
ALTER TABLE public.payment_attempts
  ADD CONSTRAINT payment_attempts_status_check CHECK (status IN (
    'created', 'authorized', 'captured', 'failed', 'expired',
    'manual_review', 'refund_pending', 'partially_refunded', 'refunded'
  ));
ALTER TABLE public.orders
  DROP CONSTRAINT orders_shipping_quote_state_check,
  DROP CONSTRAINT orders_status_check,
  ALTER COLUMN shipping_amount SET NOT NULL,
  ALTER COLUMN total_amount SET NOT NULL;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_status_check CHECK (status IN (
    'pending_payment', 'payment_failed', 'expired_payment',
    'manual_payment_review', 'paid', 'processing', 'partially_shipped',
    'shipped', 'delivered', 'cancelled', 'refund_pending',
    'partially_refunded', 'refunded'
  ));

CREATE OR REPLACE FUNCTION public.protect_order_record() RETURNS trigger
LANGUAGE plpgsql AS $$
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

CREATE OR REPLACE FUNCTION public.protect_payment_attempt_record() RETURNS trigger
LANGUAGE plpgsql AS $$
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
  `);
};
