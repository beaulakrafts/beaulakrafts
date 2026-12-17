// What customers can see and buy. Expects products as p and product_availability as pa.
export function publicProductWhere(extraWhere = "") {
  return `p.publication_status = 'published'
          AND p.sales_status = 'available'
          AND pa.catalog_status = 'active'
          ${extraWhere}`;
}
