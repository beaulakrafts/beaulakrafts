// Whether product p is listed in a category, as its main one or an extra one.
export function listedInCategory(categoryId: string) {
  return `(p.category_id = ${categoryId} OR EXISTS (
            SELECT 1 FROM product_extra_categories AS extra
            WHERE extra.product_id = p.id AND extra.category_id = ${categoryId}
          ))`;
}

// What customers can see and buy. Expects products as p and product_availability as pa.
export function publicProductWhere(extraWhere = "") {
  return `p.publication_status = 'published'
          AND p.sales_status = 'available'
          AND pa.catalog_status = 'active'
          ${extraWhere}`;
}
