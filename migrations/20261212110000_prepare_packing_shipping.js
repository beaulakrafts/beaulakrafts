// Prepares measured packing and guest shipping quotes; it does not enable checkout.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE public.delhivery_pickup_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  pickup_name text NOT NULL CHECK (btrim(pickup_name) <> ''),
  pickup_pincode text NOT NULL CHECK (pickup_pincode ~ '^[1-9][0-9]{5}$'),
  is_active boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT
);

CREATE TABLE public.order_packing (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  reservation_id uuid NOT NULL UNIQUE,
  pickup_name text NOT NULL CHECK (btrim(pickup_name) <> ''),
  pickup_pincode text NOT NULL CHECK (pickup_pincode ~ '^[1-9][0-9]{5}$'),
  status text NOT NULL CHECK (status IN ('packing', 'ready', 'revalidation_required')),
  consolidation_confirmed_at timestamptz NOT NULL,
  started_at timestamptz NOT NULL,
  extension_expires_at timestamptz NOT NULL,
  started_by uuid NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  FOREIGN KEY (reservation_id, order_id)
    REFERENCES public.inventory_reservations(id, order_id) ON DELETE RESTRICT,
  CHECK (extension_expires_at > started_at AND extension_expires_at <= started_at + interval '2 hours')
);

CREATE TABLE public.order_parcels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.order_packing(order_id) ON DELETE RESTRICT,
  length_cm numeric(10, 2) NOT NULL CHECK (length_cm > 0),
  width_cm numeric(10, 2) NOT NULL CHECK (width_cm > 0),
  height_cm numeric(10, 2) NOT NULL CHECK (height_cm > 0),
  gross_weight_g numeric(12, 3) NOT NULL CHECK (gross_weight_g > 0),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  voided_at timestamptz,
  voided_by uuid REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  CHECK ((voided_at IS NULL) = (voided_by IS NULL)),
  UNIQUE (id, order_id)
);

CREATE TABLE public.guest_order_access (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);

CREATE TABLE public.order_shipping_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.order_packing(order_id) ON DELETE RESTRICT,
  parcel_id uuid NOT NULL,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  response jsonb NOT NULL CHECK (jsonb_typeof(response) = 'object'),
  quoted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  FOREIGN KEY (parcel_id, order_id) REFERENCES public.order_parcels(id, order_id) ON DELETE RESTRICT,
  CHECK (expires_at > quoted_at),
  CHECK (accepted_at IS NULL OR (accepted_at >= quoted_at AND accepted_at < expires_at))
);
CREATE INDEX order_shipping_quotes_order_idx ON public.order_shipping_quotes (order_id, quoted_at DESC, id);

CREATE TABLE public.carrier_shipping_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  carrier_reference text NOT NULL UNIQUE CHECK (btrim(carrier_reference) <> ''),
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  customer_shipping_amount numeric(12, 2) NOT NULL CHECK (customer_shipping_amount >= 0),
  business_adjustment numeric(13, 2) GENERATED ALWAYS AS (amount - customer_shipping_amount) STORED,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT
);

CREATE FUNCTION public.mark_packing_for_revalidation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status IN ('expired', 'released') AND OLD.status = 'active' THEN
    UPDATE public.order_packing SET status = 'revalidation_required'
    WHERE reservation_id = NEW.id AND status <> 'revalidation_required';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_packing_for_revalidation() FROM PUBLIC;
CREATE TRIGGER reservation_packing_revalidation
AFTER UPDATE OF status ON public.inventory_reservations
FOR EACH ROW EXECUTE FUNCTION public.mark_packing_for_revalidation();

CREATE FUNCTION public.revoke_finished_guest_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.paid_at IS NOT NULL OR NEW.status IN (
    'paid', 'cancelled', 'expired_payment', 'processing', 'partially_shipped',
    'shipped', 'delivered', 'refund_pending', 'partially_refunded', 'refunded'
  ) THEN
    UPDATE public.guest_order_access SET revoked_at = clock_timestamp()
    WHERE order_id = NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_finished_guest_access() FROM PUBLIC;
CREATE TRIGGER finished_order_revoke_guest_access
AFTER UPDATE OF status, paid_at ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.revoke_finished_guest_access();

GRANT SELECT ON public.delhivery_pickup_settings, public.order_packing,
  public.order_parcels, public.guest_order_access, public.order_shipping_quotes,
  public.carrier_shipping_invoices TO beaulakrafts_app;
GRANT INSERT (singleton, pickup_name, pickup_pincode, is_active, updated_by),
  UPDATE (pickup_name, pickup_pincode, is_active, updated_at, updated_by)
  ON public.delhivery_pickup_settings TO beaulakrafts_app;
GRANT INSERT (order_id, reservation_id, pickup_name, pickup_pincode, status,
              consolidation_confirmed_at, started_at, extension_expires_at, started_by),
  UPDATE (status) ON public.order_packing TO beaulakrafts_app;
GRANT INSERT (id, order_id, length_cm, width_cm, height_cm, gross_weight_g, recorded_by)
  ON public.order_parcels TO beaulakrafts_app;
GRANT UPDATE (voided_at, voided_by) ON public.order_parcels TO beaulakrafts_app;
GRANT INSERT (order_id, token_hash, expires_at), UPDATE (revoked_at)
  ON public.guest_order_access TO beaulakrafts_app;
GRANT INSERT (id, order_id, parcel_id, amount, response, expires_at),
  UPDATE (accepted_at) ON public.order_shipping_quotes TO beaulakrafts_app;
GRANT INSERT (order_id, carrier_reference, amount, customer_shipping_amount, recorded_by)
  ON public.carrier_shipping_invoices TO beaulakrafts_app;
GRANT UPDATE (expires_at) ON public.inventory_reservations TO beaulakrafts_app;
GRANT UPDATE (shipping_amount, total_amount) ON public.orders TO beaulakrafts_app;
GRANT UPDATE (amount) ON public.payment_attempts TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.order_packing, public.order_parcels, public.guest_order_access,
  public.order_shipping_quotes, public.carrier_shipping_invoices,
  public.delhivery_pickup_settings IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.order_packing)
    OR EXISTS (SELECT 1 FROM public.guest_order_access)
    OR EXISTS (SELECT 1 FROM public.carrier_shipping_invoices)
    OR EXISTS (SELECT 1 FROM public.delhivery_pickup_settings) THEN
    RAISE EXCEPTION 'Cannot remove shipping workflow while its records exist';
  END IF;
END;
$$;
REVOKE UPDATE (amount) ON public.payment_attempts FROM beaulakrafts_app;
REVOKE UPDATE (shipping_amount, total_amount) ON public.orders FROM beaulakrafts_app;
REVOKE UPDATE (expires_at) ON public.inventory_reservations FROM beaulakrafts_app;
DROP TRIGGER reservation_packing_revalidation ON public.inventory_reservations;
DROP FUNCTION public.mark_packing_for_revalidation();
DROP TRIGGER finished_order_revoke_guest_access ON public.orders;
DROP FUNCTION public.revoke_finished_guest_access();
DROP TABLE public.carrier_shipping_invoices, public.order_shipping_quotes,
  public.guest_order_access, public.order_parcels, public.order_packing,
  public.delhivery_pickup_settings;
  `);
};
