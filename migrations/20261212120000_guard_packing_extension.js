// Restricts reservation extensions to one recorded packing operation.
exports.up = (pgm) => {
  pgm.sql(String.raw`
REVOKE UPDATE (expires_at) ON public.inventory_reservations FROM beaulakrafts_app;
REVOKE INSERT (order_id, reservation_id, pickup_name, pickup_pincode, status,
               consolidation_confirmed_at, started_at, extension_expires_at, started_by)
  ON public.order_packing FROM beaulakrafts_app;

DO $$
BEGIN
  IF current_user = 'beaulakrafts_app' OR pg_has_role('beaulakrafts_app', current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'Packing function owner must not be assumable by the runtime role';
  END IF;
END;
$$;

CREATE FUNCTION public.guard_reservation_expiry_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at
     AND current_user <> pg_get_userbyid((
       SELECT proowner FROM pg_proc WHERE oid = 'public.begin_order_packing(uuid,uuid,integer)'::regprocedure
     )) THEN
    RAISE EXCEPTION 'Reservation expiry may only be changed by the packing function';
  END IF;
  IF ROW(NEW.id, NEW.order_id, NEW.payment_attempt_id, NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id, OLD.order_id, OLD.payment_attempt_id, OLD.created_at)
     AND current_user <> pg_get_userbyid((
       SELECT proowner FROM pg_proc WHERE oid = 'public.begin_order_packing(uuid,uuid,integer)'::regprocedure
     )) THEN
    RAISE EXCEPTION 'Reservation identity and creation time are immutable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_reservation_expiry_update() FROM PUBLIC;
CREATE TRIGGER reservation_expiry_update_guard
BEFORE UPDATE OF expires_at, id, order_id, payment_attempt_id, created_at ON public.inventory_reservations
FOR EACH ROW EXECUTE FUNCTION public.guard_reservation_expiry_update();

CREATE FUNCTION public.guard_initial_reservation_expiry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.created_at > transaction_timestamp()
    OR NEW.expires_at > NEW.created_at + interval '15 minutes'
    OR NEW.expires_at > transaction_timestamp() + interval '15 minutes'
    OR EXISTS (SELECT 1 FROM public.order_packing WHERE order_id = NEW.order_id)
    OR ((EXISTS (SELECT 1 FROM public.guest_order_access WHERE order_id = NEW.order_id)
         OR EXISTS (SELECT 1 FROM public.orders WHERE id = NEW.order_id AND status = 'pending_shipping'))
        AND EXISTS (SELECT 1 FROM public.inventory_reservations WHERE order_id = NEW.order_id)) THEN
    RAISE EXCEPTION 'Invalid initial reservation expiry or previously packed order';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_initial_reservation_expiry() FROM PUBLIC;
CREATE TRIGGER initial_reservation_expiry_guard
BEFORE INSERT ON public.inventory_reservations
FOR EACH ROW EXECUTE FUNCTION public.guard_initial_reservation_expiry();

CREATE FUNCTION public.guard_packing_record() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Packing records cannot be deleted';
  END IF;
  IF TG_OP = 'INSERT' AND current_user <> pg_get_userbyid((
    SELECT proowner FROM pg_proc WHERE oid = 'public.begin_order_packing(uuid,uuid,integer)'::regprocedure
  )) THEN
    RAISE EXCEPTION 'Packing must be started by the packing function';
  END IF;
  IF TG_OP = 'UPDATE' AND ROW(NEW.order_id, NEW.reservation_id, NEW.started_at, NEW.extension_expires_at,
                             NEW.pickup_name, NEW.pickup_pincode, NEW.consolidation_confirmed_at, NEW.started_by)
    IS DISTINCT FROM ROW(OLD.order_id, OLD.reservation_id, OLD.started_at, OLD.extension_expires_at,
                         OLD.pickup_name, OLD.pickup_pincode, OLD.consolidation_confirmed_at, OLD.started_by) THEN
    RAISE EXCEPTION 'Packing extension records are immutable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_packing_record() FROM PUBLIC;
CREATE TRIGGER packing_record_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.order_packing
FOR EACH ROW EXECUTE FUNCTION public.guard_packing_record();

CREATE FUNCTION public.begin_order_packing(p_order_id uuid, p_admin_id uuid, p_minutes integer)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_attempt public.payment_attempts%ROWTYPE;
  v_reservation public.inventory_reservations%ROWTYPE;
  v_pickup public.delhivery_pickup_settings%ROWTYPE;
  v_started timestamptz;
  v_expires timestamptz;
BEGIN
  IF current_user = 'beaulakrafts_app' OR pg_has_role('beaulakrafts_app', current_user, 'MEMBER') THEN
    RAISE EXCEPTION 'Packing function owner must not be assumable by the runtime role';
  END IF;
  IF p_minutes IS NULL OR p_minutes < 1 OR p_minutes > 120 THEN
    RAISE EXCEPTION 'Invalid packing extension';
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.status <> 'pending_shipping' OR v_order.paid_at IS NOT NULL THEN
    RAISE EXCEPTION 'Order is not eligible for packing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.order_packing WHERE order_id = p_order_id) THEN
    RAISE EXCEPTION 'Packing extension has already been recorded';
  END IF;
  PERFORM 1 FROM public.payment_attempts WHERE order_id = p_order_id ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM public.payment_attempts WHERE order_id = p_order_id) <> 1 THEN
    RAISE EXCEPTION 'Payment requires reconciliation before packing';
  END IF;
  SELECT * INTO v_attempt FROM public.payment_attempts WHERE order_id = p_order_id;
  IF v_attempt.status <> 'awaiting_shipping' OR v_attempt.provider_order_id IS NOT NULL
     OR v_attempt.provider_payment_id IS NOT NULL OR v_attempt.checkout_signature_verified_at IS NOT NULL
     OR v_attempt.captured_at IS NOT NULL THEN
    RAISE EXCEPTION 'Payment requires reconciliation before packing';
  END IF;
  SELECT * INTO v_reservation FROM public.inventory_reservations
  WHERE order_id = p_order_id AND payment_attempt_id = v_attempt.id AND status = 'active'
  FOR UPDATE;
  v_started := clock_timestamp();
  IF NOT FOUND OR v_reservation.expires_at <= v_started THEN
    RAISE EXCEPTION 'Reservation is not active';
  END IF;
  SELECT * INTO v_pickup FROM public.delhivery_pickup_settings
  WHERE singleton AND is_active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active central pickup is required';
  END IF;
  v_expires := GREATEST(v_reservation.expires_at, v_started + p_minutes * interval '1 minute');
  IF v_expires > v_started + interval '2 hours' THEN
    RAISE EXCEPTION 'Packing extension exceeds two hours';
  END IF;
  UPDATE public.inventory_reservations SET expires_at = v_expires WHERE id = v_reservation.id;
  INSERT INTO public.order_packing
    (order_id, reservation_id, pickup_name, pickup_pincode, status, consolidation_confirmed_at,
     started_at, extension_expires_at, started_by)
  VALUES (p_order_id, v_reservation.id, v_pickup.pickup_name, v_pickup.pickup_pincode, 'packing',
          v_started, v_started, v_expires, p_admin_id);
  RETURN v_expires;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_order_packing(uuid, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.begin_order_packing(uuid, uuid, integer) TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP TRIGGER packing_record_guard ON public.order_packing;
DROP FUNCTION public.guard_packing_record();
DROP TRIGGER reservation_expiry_update_guard ON public.inventory_reservations;
DROP FUNCTION public.guard_reservation_expiry_update();
DROP FUNCTION public.begin_order_packing(uuid, uuid, integer);
DROP TRIGGER initial_reservation_expiry_guard ON public.inventory_reservations;
DROP FUNCTION public.guard_initial_reservation_expiry();
GRANT INSERT (order_id, reservation_id, pickup_name, pickup_pincode, status,
              consolidation_confirmed_at, started_at, extension_expires_at, started_by)
  ON public.order_packing TO beaulakrafts_app;
GRANT UPDATE (expires_at) ON public.inventory_reservations TO beaulakrafts_app;
  `);
};
