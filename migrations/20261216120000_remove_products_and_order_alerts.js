// Lets admins remove products while keeping their order and stock history, and
// records which new-order alerts have reached the shop owner.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.products
  ADD COLUMN removed_at timestamptz,
  ADD COLUMN removed_by uuid REFERENCES public.admin_users(id) ON DELETE SET NULL,
  ADD CONSTRAINT products_removed_not_published_check CHECK (
    removed_at IS NULL OR publication_status = 'draft');
CREATE INDEX products_removed_by_idx ON public.products (removed_by);

-- A removed product must not block its SKU or web address from being used again.
DROP INDEX public.products_sku_ci_uq;
CREATE UNIQUE INDEX products_sku_ci_uq ON public.products (lower(btrim(sku))) WHERE removed_at IS NULL;
DROP INDEX public.products_seo_slug_ci_uq;
CREATE UNIQUE INDEX products_seo_slug_ci_uq ON public.products (lower(seo_slug))
  WHERE seo_slug IS NOT NULL AND removed_at IS NULL;

CREATE TABLE public.order_alerts (
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts > 0),
  last_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz,
  PRIMARY KEY (order_id, channel)
);
REVOKE ALL ON public.order_alerts FROM PUBLIC, beaulakrafts_app;
GRANT SELECT, INSERT ON public.order_alerts TO beaulakrafts_app;
GRANT UPDATE (attempts, last_attempt_at, sent_at) ON public.order_alerts TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
LOCK TABLE public.products IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.products WHERE removed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot forget which products were removed';
  END IF;
END;
$$;
DROP TABLE public.order_alerts;
DROP INDEX public.products_sku_ci_uq;
DROP INDEX public.products_seo_slug_ci_uq;
ALTER TABLE public.products
  DROP CONSTRAINT products_removed_not_published_check, DROP COLUMN removed_by, DROP COLUMN removed_at;
CREATE UNIQUE INDEX products_sku_ci_uq ON public.products (lower(btrim(sku)));
CREATE UNIQUE INDEX products_seo_slug_ci_uq ON public.products (lower(seo_slug)) WHERE seo_slug IS NOT NULL;
  `);
};
