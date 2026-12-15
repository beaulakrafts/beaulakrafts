// Lets checkout charge Delhivery shipping before packing, from packed product measurements.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.products
  ADD COLUMN packed_weight_g numeric(9, 2),
  ADD COLUMN packed_length_cm numeric(7, 2),
  ADD COLUMN packed_width_cm numeric(7, 2),
  ADD COLUMN packed_height_cm numeric(7, 2),
  ADD CONSTRAINT products_packed_measurements_check CHECK (
    num_nonnulls(packed_weight_g, packed_length_cm, packed_width_cm, packed_height_cm) IN (0, 4)
    AND (packed_weight_g IS NULL OR (
      packed_weight_g > 0 AND packed_length_cm > 0 AND packed_width_cm > 0 AND packed_height_cm > 0))
  );

CREATE TABLE public.order_upfront_shipping (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  chargeable_weight_g integer NOT NULL CHECK (chargeable_weight_g > 0),
  pickup_pincode text NOT NULL CHECK (pickup_pincode ~ '^[1-9][0-9]{5}$'),
  destination_pincode text NOT NULL CHECK (destination_pincode ~ '^[1-9][0-9]{5}$'),
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  quoted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON public.order_upfront_shipping FROM PUBLIC, beaulakrafts_app;
GRANT SELECT ON public.order_upfront_shipping TO beaulakrafts_app;
GRANT INSERT (order_id, amount, chargeable_weight_g, pickup_pincode, destination_pincode, items)
  ON public.order_upfront_shipping TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.order_upfront_shipping IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.order_upfront_shipping) THEN
    RAISE EXCEPTION 'Cannot remove recorded upfront shipping charges';
  END IF;
END;
$$;
DROP TABLE public.order_upfront_shipping;
ALTER TABLE public.products
  DROP CONSTRAINT products_packed_measurements_check,
  DROP COLUMN packed_weight_g, DROP COLUMN packed_length_cm,
  DROP COLUMN packed_width_cm, DROP COLUMN packed_height_cm;
  `);
};
