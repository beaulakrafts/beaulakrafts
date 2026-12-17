type Queryable = {
  query: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

// Deletes a category no product belongs to, and takes it off the home page's
// list, where a missing category would stop the content from being saved.
export async function deleteCategoryRecord(
  client: Queryable,
  id: string,
): Promise<"deleted" | "in-use" | "missing"> {
  const result = await client.query(
    `WITH removed AS (
       DELETE FROM categories AS c
       WHERE c.id = $1
         AND NOT EXISTS (SELECT 1 FROM products AS p WHERE p.category_id = c.id)
         AND NOT EXISTS (
           SELECT 1 FROM product_extra_categories AS extra
           JOIN products AS p ON p.id = extra.product_id AND p.removed_at IS NULL
           WHERE extra.category_id = c.id
         )
       RETURNING c.id
     ), tidied AS (
       UPDATE website_content AS w
       SET content = jsonb_set(
         w.content, '{collections,categoryIds}',
         (w.content #> '{collections,categoryIds}') - removed.id::text
       )
       FROM removed
       WHERE w.content #> '{collections,categoryIds}' @> to_jsonb(removed.id::text)
     )
     SELECT id FROM removed`,
    [id],
  );
  if (result.rows.length) return "deleted";
  const existing = await client.query("SELECT id FROM categories WHERE id = $1", [id]);
  return existing.rows.length ? "in-use" : "missing";
}
