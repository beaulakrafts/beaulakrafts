// Lets a product come in a choice of colours. They share one price and one stock count.
// Checkout reads them through a function, as it cannot read products directly.
exports.up = (pgm) => {
  pgm.sql(String.raw`
ALTER TABLE public.products
  ADD COLUMN colours text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT products_colours_check CHECK (cardinality(colours) <= 12);
CREATE FUNCTION public.checkout_colours(product_ids uuid[])
RETURNS TABLE (product_id uuid, colours text[])
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT p.id, p.colours FROM public.products p
  WHERE p.id = ANY(product_ids) AND p.publication_status = 'published'
    AND p.sales_status = 'available';
$$;
REVOKE ALL ON FUNCTION public.checkout_colours(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkout_colours(uuid[]) TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(String.raw`
DROP FUNCTION public.checkout_colours(uuid[]);
ALTER TABLE public.products
  DROP CONSTRAINT products_colours_check,
  DROP COLUMN colours;
  `);
};
