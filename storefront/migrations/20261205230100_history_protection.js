// Adds immutable history and order deletion protections.
exports.up = (pgm) => {
  pgm.sql(String.raw`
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
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TRIGGER IF EXISTS shipment_tracking_events_append_only ON shipment_tracking_events;
DROP TRIGGER IF EXISTS shipments_no_delete ON shipments;
DROP TRIGGER IF EXISTS refunds_preserve_history ON refunds;
DROP TRIGGER IF EXISTS inventory_reservation_items_immutable ON inventory_reservation_items;
DROP TRIGGER IF EXISTS order_status_history_append_only ON order_status_history;
DROP TRIGGER IF EXISTS payment_webhook_events_preserve_history ON payment_webhook_events;
DROP TRIGGER IF EXISTS inventory_movements_append_only ON inventory_movements;
DROP TRIGGER IF EXISTS inventory_reservations_no_delete ON inventory_reservations;
DROP TRIGGER IF EXISTS manual_payment_reviews_no_delete ON manual_payment_reviews;
DROP TRIGGER IF EXISTS payment_attempts_preserve_history ON payment_attempts;
DROP TRIGGER IF EXISTS order_addresses_immutable ON order_addresses;
DROP TRIGGER IF EXISTS order_items_immutable ON order_items;
DROP TRIGGER IF EXISTS orders_preserve_history ON orders;
DROP FUNCTION IF EXISTS protect_refund_record();
DROP FUNCTION IF EXISTS protect_payment_webhook_event();
DROP FUNCTION IF EXISTS protect_payment_attempt_record();
DROP FUNCTION IF EXISTS reject_history_delete();
DROP FUNCTION IF EXISTS reject_immutable_record_mutation();
DROP FUNCTION IF EXISTS protect_order_record();
  `);
};
