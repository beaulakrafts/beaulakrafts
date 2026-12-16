// Orders now pay one flat delivery charge, so there is no parcel weight or route to record.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.order_upfront_shipping
  ALTER COLUMN chargeable_weight_g DROP NOT NULL,
  ALTER COLUMN pickup_pincode DROP NOT NULL,
  ALTER COLUMN destination_pincode DROP NOT NULL,
  ALTER COLUMN items DROP NOT NULL,
  DROP CONSTRAINT order_upfront_shipping_amount_check,
  ADD CONSTRAINT order_upfront_shipping_amount_check CHECK (amount >= 0);
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.order_upfront_shipping IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.order_upfront_shipping WHERE chargeable_weight_g IS NULL) THEN
    RAISE EXCEPTION 'Cannot restore courier pricing over recorded flat delivery charges';
  END IF;
END;
$$;
ALTER TABLE public.order_upfront_shipping
  ALTER COLUMN chargeable_weight_g SET NOT NULL,
  ALTER COLUMN pickup_pincode SET NOT NULL,
  ALTER COLUMN destination_pincode SET NOT NULL,
  ALTER COLUMN items SET NOT NULL,
  DROP CONSTRAINT order_upfront_shipping_amount_check,
  ADD CONSTRAINT order_upfront_shipping_amount_check CHECK (amount > 0);
  `);
};
