exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE FUNCTION public.checkout_bulk_pricing(product_ids uuid[])
RETURNS TABLE (
  product_id uuid, id uuid, minimum_quantity integer,
  maximum_quantity integer, unit_price text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT t.product_id, t.id, t.minimum_quantity, t.maximum_quantity, t.unit_price::text
  FROM public.bulk_pricing_tiers t
  JOIN public.products p ON p.id = t.product_id
  JOIN public.categories c ON c.id = p.category_id
  WHERE t.product_id = ANY(product_ids) AND t.is_active
    AND p.publication_status = 'published' AND p.sales_status = 'available' AND c.is_active
  ORDER BY t.product_id, t.minimum_quantity;
$$;
REVOKE ALL ON FUNCTION public.checkout_bulk_pricing(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkout_bulk_pricing(uuid[]) TO beaulakrafts_app;
GRANT INSERT (bulk_pricing_tier_id, bulk_tier_snapshot) ON public.order_items TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
REVOKE INSERT (bulk_pricing_tier_id, bulk_tier_snapshot) ON public.order_items FROM beaulakrafts_app;
DROP FUNCTION public.checkout_bulk_pricing(uuid[]);
  `);
};
