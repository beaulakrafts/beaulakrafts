// Fills in the product code and web address, so the owner never has to.
type Client = { query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

// The next BK- number. Removed products count too, so an old code on a past
// order never points to a new product.
export async function nextProductCode(client: Client) {
  const { rows } = await client.query(
    `SELECT COALESCE(max(substring(btrim(sku) from '^[Bb][Kk]-([0-9]{1,6})$')::integer), 100) + 1 AS next FROM products`,
  );
  return `BK-${rows[0].next}`;
}

export function webAddress(name: string) {
  return name.normalize("NFKD").replace(/[̀-ͯ'’]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").slice(0, 80).replace(/^-+|-+$/g, "");
}

// "peony-jar-candle", or "peony-jar-candle-2" when another product has it.
export async function freeWebAddress(client: Client, name: string, productId: string | null) {
  const base = webAddress(name);
  if (!base) return null;
  const { rows } = await client.query(
    `SELECT lower(seo_slug) AS slug FROM products
     WHERE removed_at IS NULL AND id IS DISTINCT FROM $2::uuid
       AND (lower(seo_slug) = $1 OR lower(seo_slug) LIKE $1 || '-%')`,
    [base, productId],
  );
  const taken = new Set(rows.map((row) => row.slug));
  let address = base;
  for (let n = 2; taken.has(address); n++) address = `${base}-${n}`;
  return address;
}
