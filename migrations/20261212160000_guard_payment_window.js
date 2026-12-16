// Grants one bounded payment window without exposing reservation expiry updates.
exports.up = (pgm) => {
  pgm.sql(String.raw`
DO $$
BEGIN
  IF current_user = 'beaulakrafts_app'
     OR pg_has_role('beaulakrafts_app', current_user, 'MEMBER')
     OR current_user <> pg_get_userbyid((
       SELECT proowner FROM pg_proc WHERE oid = 'public.begin_order_packing(uuid,uuid,integer)'::regprocedure
     )) THEN
    RAISE EXCEPTION 'Payment window owner must be the non-runtime packing function owner';
  END IF;
END;
$$;

CREATE TABLE public.payment_reservation_windows (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  reservation_id uuid NOT NULL UNIQUE,
  quote_id uuid NOT NULL REFERENCES public.order_shipping_quotes(id) ON DELETE RESTRICT,
  accepted_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (reservation_id, order_id)
    REFERENCES public.inventory_reservations(id, order_id) ON DELETE RESTRICT
);

CREATE FUNCTION public.begin_payment_reservation_window(p_order_id uuid, p_token_hash text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_attempt public.payment_attempts%ROWTYPE;
  v_reservation public.inventory_reservations%ROWTYPE;
  v_quote public.order_shipping_quotes%ROWTYPE;
  v_expires timestamptz;
BEGIN
  SELECT o.* INTO v_order FROM public.orders o
  JOIN public.guest_order_access a ON a.order_id = o.id
  WHERE o.id = p_order_id AND a.token_hash = p_token_hash AND a.revoked_at IS NULL
    AND a.expires_at > clock_timestamp() FOR UPDATE OF o;
  IF NOT FOUND OR v_order.status <> 'pending_payment' OR v_order.paid_at IS NOT NULL THEN
    RAISE EXCEPTION 'Order is not eligible for a payment window';
  END IF;
  PERFORM 1 FROM public.payment_attempts WHERE order_id = p_order_id ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM public.payment_attempts WHERE order_id = p_order_id) <> 1 THEN
    RAISE EXCEPTION 'Payment requires reconciliation';
  END IF;
  SELECT * INTO v_attempt FROM public.payment_attempts WHERE order_id = p_order_id;
  IF v_attempt.status <> 'created' OR v_attempt.amount IS DISTINCT FROM v_order.total_amount
     OR v_attempt.provider_order_id IS NOT NULL OR v_attempt.provider_payment_id IS NOT NULL
     OR v_attempt.checkout_signature_verified_at IS NOT NULL OR v_attempt.captured_at IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.razorpay_order_initiations WHERE payment_attempt_id = v_attempt.id) THEN
    RAISE EXCEPTION 'Payment requires reconciliation';
  END IF;
  SELECT r.* INTO v_reservation FROM public.inventory_reservations r
  JOIN public.order_packing p ON p.reservation_id = r.id AND p.order_id = r.order_id
  JOIN public.delhivery_pickup_settings s ON s.singleton AND s.is_active
    AND s.pickup_name = p.pickup_name AND s.pickup_pincode = p.pickup_pincode
  WHERE r.order_id = p_order_id AND r.payment_attempt_id = v_attempt.id
    AND r.status = 'active' AND p.status = 'ready' FOR UPDATE OF r, p FOR SHARE OF s;
  IF NOT FOUND OR v_reservation.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Reservation is not active';
  END IF;
  SELECT * INTO v_quote FROM public.order_shipping_quotes
  WHERE order_id = p_order_id ORDER BY quoted_at DESC, id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_quote.accepted_at IS NULL
     OR v_quote.amount IS DISTINCT FROM v_order.shipping_amount
     OR v_order.total_amount IS DISTINCT FROM v_order.items_subtotal + v_quote.amount
     OR NOT EXISTS (
       SELECT 1 FROM public.order_parcels
       WHERE id = v_quote.parcel_id AND order_id = p_order_id AND voided_at IS NULL
     )
     OR (SELECT count(*) FROM public.order_parcels WHERE order_id = p_order_id AND voided_at IS NULL) <> 1 THEN
    RAISE EXCEPTION 'An accepted shipping quote is required';
  END IF;
  IF v_reservation.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'Reservation is not active';
  END IF;
  SELECT expires_at INTO v_expires FROM public.payment_reservation_windows WHERE order_id = p_order_id;
  IF FOUND THEN
    RETURN v_expires;
  END IF;
  v_expires := GREATEST(v_reservation.expires_at, v_quote.accepted_at + interval '30 minutes');
  INSERT INTO public.payment_reservation_windows
    (order_id, reservation_id, quote_id, accepted_at, expires_at)
  VALUES (p_order_id, v_reservation.id, v_quote.id, v_quote.accepted_at, v_expires);
  UPDATE public.inventory_reservations SET expires_at = v_expires
  WHERE id = v_reservation.id AND expires_at > clock_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reservation is not active';
  END IF;
  RETURN v_expires;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_payment_reservation_window(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.begin_payment_reservation_window(uuid, text) TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.payment_reservation_windows IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.payment_reservation_windows) THEN
    RAISE EXCEPTION 'Cannot remove recorded payment reservation windows';
  END IF;
END;
$$;
DROP FUNCTION public.begin_payment_reservation_window(uuid, text);
DROP TABLE public.payment_reservation_windows;
  `);
};
