// Retains historical bulk pricing tiers while enforcing active pricing rules.
exports.up = (pgm) => {
  pgm.sql(String.raw`
-- Runs in node-pg-migrate's single transaction. The lock blocks old writers
-- until commit; the application role must not have DELETE.
LOCK TABLE public.bulk_pricing_tiers IN ACCESS EXCLUSIVE MODE;

ALTER TABLE public.bulk_pricing_tiers
  ADD COLUMN is_active boolean NOT NULL DEFAULT true;

ALTER TABLE public.bulk_pricing_tiers
  DROP CONSTRAINT bulk_pricing_tiers_no_overlap;
ALTER TABLE public.bulk_pricing_tiers
  ADD CONSTRAINT bulk_pricing_tiers_no_overlap
  EXCLUDE USING gist (
    product_id WITH =,
    inclusive_quantity_range WITH &&
  ) WHERE (is_active);

CREATE OR REPLACE FUNCTION public.enforce_bulk_tier_minimum_order()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_product_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    target_product_id := COALESCE(NEW.id, OLD.id);
  ELSE
    target_product_id := COALESCE(NEW.product_id, OLD.product_id);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.bulk_pricing_tiers AS tier
    JOIN public.products AS product ON product.id = tier.product_id
    WHERE tier.product_id = target_product_id
      AND tier.is_active
      AND tier.maximum_quantity IS NOT NULL
      AND tier.maximum_quantity < product.minimum_order_quantity
  ) THEN
    RAISE EXCEPTION 'A bulk tier must include an orderable quantity';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE DELETE ON public.bulk_pricing_tiers FROM beaulakrafts_app;
GRANT UPDATE (is_active) ON public.bulk_pricing_tiers TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.bulk_pricing_tiers IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.bulk_pricing_tiers WHERE NOT is_active) THEN
    RAISE EXCEPTION 'Cannot roll back bulk tier versioning while retired tiers exist';
  END IF;
END;
$$;

ALTER TABLE public.bulk_pricing_tiers
  DROP CONSTRAINT bulk_pricing_tiers_no_overlap;
ALTER TABLE public.bulk_pricing_tiers
  ADD CONSTRAINT bulk_pricing_tiers_no_overlap
  EXCLUDE USING gist (
    product_id WITH =,
    inclusive_quantity_range WITH &&
  );

CREATE OR REPLACE FUNCTION public.enforce_bulk_tier_minimum_order()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_product_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    target_product_id := COALESCE(NEW.id, OLD.id);
  ELSE
    target_product_id := COALESCE(NEW.product_id, OLD.product_id);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.bulk_pricing_tiers AS tier
    JOIN public.products AS product ON product.id = tier.product_id
    WHERE tier.product_id = target_product_id
      AND tier.maximum_quantity IS NOT NULL
      AND tier.maximum_quantity < product.minimum_order_quantity
  ) THEN
    RAISE EXCEPTION 'A bulk tier must include an orderable quantity';
  END IF;
  RETURN NULL;
END;
$$;

ALTER TABLE public.bulk_pricing_tiers DROP COLUMN is_active;
  `);
};
