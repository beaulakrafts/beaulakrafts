// Lets a product also be listed in other categories, such as a seasonal one.
// products.category_id stays the main category, which checkout relies on.
exports.up = (pgm) => {
  pgm.sql(String.raw`
CREATE TABLE public.product_extra_categories (
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, category_id)
);
CREATE INDEX product_extra_categories_category_idx
  ON public.product_extra_categories (category_id);
GRANT SELECT, INSERT, DELETE ON public.product_extra_categories TO beaulakrafts_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql("DROP TABLE public.product_extra_categories;");
};
