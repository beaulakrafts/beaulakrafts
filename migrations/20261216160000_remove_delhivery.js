// Deletes the courier integration's tables, functions and product measurements.
// Apply only after the application that no longer reads them is live.
exports.up = (pgm) => {
  pgm.sql(String.raw`
DROP TRIGGER reservation_packing_revalidation ON public.inventory_reservations;

-- The application may still never move a reservation's expiry or identity.
CREATE OR REPLACE FUNCTION public.guard_reservation_expiry_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF current_user = pg_get_userbyid((
    SELECT relowner FROM pg_class WHERE oid = 'public.inventory_reservations'::regclass
  )) THEN
    RETURN NEW;
  END IF;
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'Reservation expiry cannot be changed';
  END IF;
  IF ROW(NEW.id, NEW.order_id, NEW.payment_attempt_id, NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id, OLD.order_id, OLD.payment_attempt_id, OLD.created_at) THEN
    RAISE EXCEPTION 'Reservation identity and creation time are immutable';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_initial_reservation_expiry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF NEW.created_at > transaction_timestamp()
    OR NEW.expires_at > NEW.created_at + interval '15 minutes'
    OR NEW.expires_at > transaction_timestamp() + interval '15 minutes'
    OR ((EXISTS (SELECT 1 FROM public.guest_order_access WHERE order_id = NEW.order_id)
         OR EXISTS (SELECT 1 FROM public.orders WHERE id = NEW.order_id AND status = 'pending_shipping'))
        AND EXISTS (SELECT 1 FROM public.inventory_reservations WHERE order_id = NEW.order_id)) THEN
    RAISE EXCEPTION 'Invalid initial reservation expiry';
  END IF;
  RETURN NEW;
END;
$function$;

DROP FUNCTION public.begin_payment_reservation_window(uuid, text);
DROP FUNCTION public.begin_order_packing(uuid, uuid, integer);
DROP FUNCTION public.mark_packing_for_revalidation();
DROP TABLE public.payment_reservation_windows, public.carrier_shipping_invoices,
  public.order_shipping_quotes, public.order_parcels, public.order_packing,
  public.delhivery_pickup_settings;
DROP FUNCTION public.guard_packing_record();

ALTER TABLE public.order_upfront_shipping
  DROP COLUMN chargeable_weight_g, DROP COLUMN pickup_pincode,
  DROP COLUMN destination_pincode, DROP COLUMN items;
ALTER TABLE public.products
  DROP COLUMN packed_weight_g, DROP COLUMN packed_length_cm,
  DROP COLUMN packed_width_cm, DROP COLUMN packed_height_cm;
  `);
};

// The deleted records cannot be rebuilt; restore them from a backup instead.
exports.down = false;
