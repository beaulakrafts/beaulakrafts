exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE FUNCTION public.lock_checkout_catalog(product_ids uuid[])
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF product_ids IS NULL OR cardinality(product_ids) < 1 OR cardinality(product_ids) > 100 THEN
    RAISE EXCEPTION 'Invalid checkout catalog request';
  END IF;
  PERFORM p.id FROM public.products p
    WHERE p.id = ANY(product_ids) AND p.publication_status = 'published'
      AND p.sales_status = 'available' ORDER BY p.id FOR UPDATE;
  PERFORM c.id FROM public.categories c
    WHERE EXISTS (SELECT 1 FROM public.products p WHERE p.id = ANY(product_ids) AND p.category_id = c.id)
    ORDER BY c.id FOR SHARE;
  PERFORM t.id FROM public.bulk_pricing_tiers t
    WHERE t.product_id = ANY(product_ids) ORDER BY t.id FOR SHARE;
END;
$$;
REVOKE ALL ON FUNCTION public.lock_checkout_catalog(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_checkout_catalog(uuid[]) TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql("DROP FUNCTION public.lock_checkout_catalog(uuid[]);");
};
