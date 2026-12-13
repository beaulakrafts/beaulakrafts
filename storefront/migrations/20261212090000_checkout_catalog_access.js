// Exposes only the public catalog data needed by cart and guest checkout.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE FUNCTION public.checkout_catalog(product_ids uuid[])
RETURNS TABLE (
  id uuid, name text, sku text, slug text, description text,
  category_id uuid, category_name text, category_slug text,
  price text, unit text, weight text, weight_unit text,
  minimum_order_quantity integer, available_quantity bigint,
  fragrances jsonb, customisations jsonb, images jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT p.id, p.name, p.sku, COALESCE(p.seo_slug, p.id::text), p.description,
         c.id, c.name, c.slug, p.product_price::text, p.unit,
         p.product_weight::text, p.product_weight_unit,
         p.minimum_order_quantity, COALESCE(a.available_quantity, 0),
         COALESCE((
           SELECT jsonb_agg(f.name ORDER BY pf.display_order)
           FROM public.product_fragrances pf
           JOIN public.fragrances f ON f.id = pf.fragrance_id
           WHERE pf.product_id = p.id AND f.is_active
         ), '[]'::jsonb),
         jsonb_build_object(
           'fragrance', COALESCE(o.fragrance, false),
           'colour', COALESCE(o.colour, false),
           'personalisedLabels', COALESCE(o.personalised_labels, false),
           'packaging', COALESCE(o.packaging, false),
           'customQuantities', COALESCE(o.custom_quantities, false)
         ),
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', pi.id, 'name', COALESCE(ma.original_filename, pi.alt_text, 'Product image'),
             'objectKey', ma.object_key
           ) ORDER BY pi.display_order)
           FROM public.product_images pi
           JOIN public.media_assets ma ON ma.id = pi.media_asset_id
           WHERE pi.product_id = p.id
         ), '[]'::jsonb)
  FROM public.products p
  JOIN public.categories c ON c.id = p.category_id
  LEFT JOIN public.product_availability a ON a.product_id = p.id
  LEFT JOIN public.product_customisation_options o ON o.product_id = p.id
  WHERE p.id = ANY(product_ids) AND p.publication_status = 'published'
    AND p.sales_status = 'available' AND c.is_active
  ORDER BY p.updated_at DESC, lower(p.name), p.id;
$$;
REVOKE ALL ON FUNCTION public.checkout_catalog(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkout_catalog(uuid[]) TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql("DROP FUNCTION public.checkout_catalog(uuid[]);");
};
