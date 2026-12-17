import type { StockQueryClient } from "./inventory-validation.ts";
import type { CheckoutPriceTier, PublicProduct } from "./public-catalog.ts";

type CatalogImage = { id: string; name: string; objectKey: string };
export type CheckoutProduct = Omit<PublicProduct, "images"> & {
  sku: string;
  images: CatalogImage[];
  bulkPricingTiers: CheckoutPriceTier[];
};

export async function lockCheckoutCatalog(client: StockQueryClient, ids: string[]): Promise<void> {
  await client.query("SELECT public.lock_checkout_catalog($1::uuid[])", [ids]);
}

export async function getCheckoutCatalog(client: StockQueryClient, ids: string[]): Promise<CheckoutProduct[]> {
  if (!ids.length) return [];
  const result = await client.query(
    `WITH tiers AS MATERIALIZED (SELECT * FROM public.checkout_bulk_pricing($1::uuid[]))
     SELECT p.*, COALESCE(
       (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.minimum_quantity) FROM tiers t WHERE t.product_id = p.id),
       '[]'::jsonb
     ) AS bulk_pricing_tiers,
     (SELECT c.colours FROM public.checkout_colours($1::uuid[]) c WHERE c.product_id = p.id) AS colours
     FROM public.checkout_catalog($1::uuid[]) p`, [ids],
  );
  const tiersByProduct = new Map<string, CheckoutPriceTier[]>();
  for (const product of result.rows) {
    if (!Array.isArray(product.bulk_pricing_tiers)) throw new Error("The checkout catalog returned invalid bulk pricing.");
    for (const row of product.bulk_pricing_tiers) {
      if (!row || typeof row !== "object" || typeof row.product_id !== "string" || typeof row.id !== "string" ||
          typeof row.minimum_quantity !== "number" || !Number.isSafeInteger(row.minimum_quantity) || row.minimum_quantity < 1 ||
          (row.maximum_quantity !== null && (typeof row.maximum_quantity !== "number" || !Number.isSafeInteger(row.maximum_quantity) ||
            row.maximum_quantity < row.minimum_quantity)) ||
          typeof row.unit_price !== "string" || !/^\d+\.\d{2}$/.test(row.unit_price)) {
        throw new Error("The checkout catalog returned invalid bulk pricing.");
      }
      const list = tiersByProduct.get(row.product_id) ?? [];
      list.push({ id: row.id, minimumQuantity: row.minimum_quantity,
        maximumQuantity: row.maximum_quantity, unitPrice: row.unit_price });
      tiersByProduct.set(row.product_id, list);
    }
  }
  return result.rows.map((row) => {
    const availableQuantity = Number(row.available_quantity);
    if (!Number.isSafeInteger(availableQuantity) || availableQuantity < 0 ||
        typeof row.price !== "string" || !/^\d+\.\d{2}$/.test(row.price)) {
      throw new Error("The checkout catalog returned invalid product data.");
    }
    return {
      id: row.id as string,
      name: row.name as string,
      sku: row.sku as string,
      slug: row.slug as string,
      description: (row.description as string | null) ?? "",
      category: { id: row.category_id as string, name: row.category_name as string, slug: row.category_slug as string },
      price: row.price,
      bulkPricingTiers: tiersByProduct.get(row.id as string) ?? [],
      unit: row.unit as string,
      weight: (row.weight as string | null) ?? "",
      weightUnit: (row.weight_unit as "" | "g" | "kg" | null) ?? "",
      minimumOrderQuantity: row.minimum_order_quantity as number,
      availableQuantity,
      inStock: availableQuantity > 0,
      fragrances: row.fragrances as string[],
      colours: (row.colours as string[] | null) ?? [],
      customisations: row.customisations as PublicProduct["customisations"],
      images: row.images as CatalogImage[],
    };
  });
}
