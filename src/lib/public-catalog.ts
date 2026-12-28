import "server-only";

import { cache } from "react";
import { db } from "@/lib/db";
import { careTipLines } from "@/lib/category-validation";
import { getCheckoutCatalog } from "@/lib/checkout-catalog";
import { getProductImageUrl } from "@/lib/product-media";
import { photoDescription } from "@/lib/seo";
import { getHomepageContent, getSeason } from "@/lib/public-content";
import { listedInCategory, publicProductWhere } from "@/lib/public-product-filter";
import { CHRISTMAS_TAG } from "@/lib/season";
import { releaseExpiredStockSoon } from "@/lib/stock-release";

export type PublicProductImage = {
  id: string;
  name: string;
  // Typed in the admin; empty means use the product name.
  alt?: string;
  url: string | null;
};

export type PublicCategory = {
  id: string;
  name: string;
  slug: string;
};

export type PublicCategoryPage = PublicCategory & { description: string | null };

export type CheckoutPriceTier = {
  id: string;
  minimumQuantity: number;
  maximumQuantity: number | null;
  unitPrice: string;
};

export type PublicProduct = {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: PublicCategory;
  // Only read for the whole catalogue, where the home page needs it.
  extraCategoryIds?: string[];
  price: string;
  bulkPricingTiers?: CheckoutPriceTier[];
  unit: string;
  weight: string;
  weightUnit: "" | "g" | "kg";
  // Optional details, only read by the product page. Checkout's copy of a product leaves them out.
  size?: { length: string; width: string; height: string } | null;
  burnTimeHours?: number | null;
  careInstructions?: string;
  seoTitle?: string;
  seoDescription?: string;
  minimumOrderQuantity: number;
  availableQuantity: number;
  inStock: boolean;
  // Only read for the shop pages; checkout does not need them.
  tags?: string[];
  // Shown on the photo while the matching season is on.
  seasonBadge?: string | null;
  fragrances: string[];
  colours: string[];
  customisations: {
    fragrance: boolean;
    colour: boolean;
    personalisedLabels: boolean;
    packaging: boolean;
    customQuantities: boolean;
  };
  images: PublicProductImage[];
};

type ProductRow = {
  tags: string[];
  colours: string[];
  id: string;
  name: string;
  seo_slug: string | null;
  description: string | null;
  category_id: string;
  category_name: string;
  category_slug: string;
  extra_category_ids?: string[];
  product_price: string;
  unit: string;
  product_weight: string | null;
  product_weight_unit: "" | "g" | "kg" | null;
  length: string | null;
  width: string | null;
  height: string | null;
  burn_time_hours: number | null;
  care_instructions: string | null;
  seo_title: string | null;
  seo_description: string | null;
  minimum_order_quantity: number;
  available_quantity: string;
};

type ImageRow = {
  product_id: string;
  id: string;
  original_filename: string | null;
  alt_text: string | null;
  object_key: string;
  display_order: number;
};

type FragranceRow = {
  product_id: string;
  name: string;
};

type CustomisationRow = {
  product_id: string;
  fragrance: boolean;
  colour: boolean;
  personalised_labels: boolean;
  packaging: boolean;
  custom_quantities: boolean;
};

async function mapPublicProducts(
  rows: ProductRow[],
): Promise<PublicProduct[]> {
  if (!rows.length) return [];
  // It may only look sold out because unpaid orders are still holding the stock.
  if (rows.some((row) => Number(row.available_quantity) < 1)) releaseExpiredStockSoon();

  const productIds = rows.map((row) => row.id);
  const [season, ribbonIds, imageResult, fragranceResult, customisationResult] =
    await Promise.all([
      getSeason(),
      getRibbonIds(),
      db.query<ImageRow>(
        `SELECT pi.product_id, pi.id, ma.original_filename, pi.alt_text,
                ma.object_key, pi.display_order
         FROM product_images AS pi
         JOIN media_assets AS ma ON ma.id = pi.media_asset_id
         WHERE pi.product_id = ANY($1::uuid[])
         ORDER BY pi.product_id, pi.display_order`,
        [productIds],
      ),
      db.query<FragranceRow>(
        `SELECT pf.product_id, f.name
         FROM product_fragrances AS pf
         JOIN fragrances AS f ON f.id = pf.fragrance_id
         WHERE pf.product_id = ANY($1::uuid[])
           AND f.is_active
         ORDER BY pf.product_id, pf.display_order`,
        [productIds],
      ),
      db.query<CustomisationRow>(
        `SELECT product_id, fragrance, colour, personalised_labels,
                packaging, custom_quantities
         FROM product_customisation_options
         WHERE product_id = ANY($1::uuid[])`,
        [productIds],
      ),
    ]);

  const imagesByProduct = new Map<string, PublicProductImage[]>();
  for (const image of imageResult.rows) {
    let url: string | null = null;
    try {
      url = getProductImageUrl(image.object_key);
    } catch {
      url = null;
    }
    const images = imagesByProduct.get(image.product_id) ?? [];
    images.push({
      id: image.id,
      name: image.original_filename ?? image.alt_text ?? "Product image",
      alt: photoDescription(image.alt_text),
      url,
    });
    imagesByProduct.set(image.product_id, images);
  }

  const fragrancesByProduct = new Map<string, string[]>();
  for (const fragrance of fragranceResult.rows) {
    const fragrances = fragrancesByProduct.get(fragrance.product_id) ?? [];
    fragrances.push(fragrance.name);
    fragrancesByProduct.set(fragrance.product_id, fragrances);
  }

  const customisationsByProduct = new Map<string, CustomisationRow>();
  for (const customisation of customisationResult.rows) {
    customisationsByProduct.set(customisation.product_id, customisation);
  }

  return rows.map((row) => {
    const availableQuantity = Number(row.available_quantity);
    const customisation = customisationsByProduct.get(row.id);
    return {
      id: row.id,
      name: row.name,
      slug: row.seo_slug ?? row.id,
      description: row.description ?? "",
      category: {
        id: row.category_id,
        name: row.category_name,
        slug: row.category_slug,
      },
      extraCategoryIds: row.extra_category_ids,
      price: row.product_price,
      unit: row.unit,
      weight: row.product_weight ?? "",
      weightUnit: row.product_weight_unit ?? "",
      // Optional details: empty or null means the product page leaves them out.
      size: row.length && row.width && row.height ? { length: row.length, width: row.width, height: row.height } : null,
      burnTimeHours: row.burn_time_hours,
      careInstructions: row.care_instructions ?? "",
      seoTitle: row.seo_title ?? "",
      seoDescription: row.seo_description ?? "",
      minimumOrderQuantity: row.minimum_order_quantity,
      availableQuantity,
      inStock: availableQuantity > 0,
      tags: row.tags,
      colours: row.colours,
      seasonBadge: season && ribbonIds.has(row.id) ? season.christmas.products.badge : null,
      fragrances: fragrancesByProduct.get(row.id) ?? [],
      customisations: {
        fragrance: customisation?.fragrance ?? false,
        colour: customisation?.colour ?? false,
        personalisedLabels: customisation?.personalised_labels ?? false,
        packaging: customisation?.packaging ?? false,
        customQuantities: customisation?.custom_quantities ?? false,
      },
      images: imagesByProduct.get(row.id) ?? [],
    };
  });
}

// The categories customers see: one with nothing to buy stays hidden.
// Cached for one page view, because the top bar and the menu both read it.
export const getPublicCategories = cache(async (): Promise<PublicCategory[]> => {
  const result = await db.query<PublicCategory>(
    `SELECT c.id, c.name, c.slug
     FROM categories AS c
     WHERE c.is_active
       AND EXISTS (
         SELECT 1
         FROM products AS p
         JOIN categories AS main ON main.id = p.category_id AND main.is_active
         JOIN product_availability AS pa ON pa.product_id = p.id
         WHERE ${publicProductWhere(`AND ${listedInCategory("c.id")}`)}
       )
     ORDER BY c.sort_order, lower(c.name)`,
  );
  return result.rows;
});

// The cover photo chosen in the admin for each category, by category id.
export async function getCategoryCovers(): Promise<Map<string, string>> {
  const result = await db.query<{ id: string; object_key: string }>(
    `SELECT c.id, cover.object_key
     FROM categories AS c
     JOIN media_assets AS cover ON cover.id = c.cover_media_id`,
  );
  return new Map(result.rows.map((row) => [row.id, getProductImageUrl(row.object_key)]));
}

// The care tips written in the admin for a category, one per line. Empty when there are none.
// The tips must never stop a product page from loading.
export async function getCategoryCareTips(categoryId: string): Promise<string[]> {
  try {
    const result = await db.query<{ care_tips: string | null }>(
      `SELECT care_tips FROM categories WHERE id = $1`,
      [categoryId],
    );
    return careTipLines(result.rows[0]?.care_tips ?? null);
  } catch {
    return [];
  }
}

// When each product and category last changed, for the sitemap. A category also
// changes when one of its products does.
export async function getLastChanged(): Promise<Map<string, Date>> {
  const result = await db.query<{ id: string; changed: Date }>(
    `SELECT p.id, p.updated_at AS changed FROM products AS p
     UNION ALL
     SELECT c.id, GREATEST(c.updated_at, max(p.updated_at)) AS changed
     FROM categories AS c
     LEFT JOIN products AS p ON p.publication_status = 'published' AND ${listedInCategory("c.id")}
     GROUP BY c.id`,
  );
  return new Map(result.rows.map(({ id, changed }) => [id, changed]));
}

// Every active category, for choosing them in the admin.
export async function getActiveCategories(): Promise<PublicCategory[]> {
  const result = await db.query<PublicCategory>(
    `SELECT c.id, c.name, c.slug
     FROM categories AS c
     WHERE c.is_active
     ORDER BY c.sort_order, lower(c.name)`,
  );
  return result.rows;
}

// Only a few products wear the ribbon, so it still means something: the ones
// chosen for the home page, or the newest when none are chosen.
const MAX_RIBBONS = 4;

const getRibbonIds = cache(async () => {
  const chosen = (await getHomepageContent()).bestsellers.productIds;
  const result = await db.query<{ id: string }>(
    `SELECT p.id
     FROM products AS p
     JOIN categories AS c ON c.id = p.category_id
     LEFT JOIN product_availability AS pa ON pa.product_id = p.id
     WHERE ${publicProductWhere("AND c.is_active AND $1 = ANY(p.tags)")}
     ORDER BY array_position($2::uuid[], p.id) NULLS LAST, p.created_at DESC, lower(p.name), p.id
     LIMIT ${MAX_RIBBONS}`,
    [CHRISTMAS_TAG, chosen],
  );
  return new Set(result.rows.map(({ id }) => id));
});

export async function getPublicProducts(): Promise<PublicProduct[]> {
  // Sold-out products aren't in this list, so unpaid orders holding stock are checked on every visit.
  releaseExpiredStockSoon();
  const result = await db.query<ProductRow>(
    `SELECT p.id, p.name, p.seo_slug, p.description, p.tags, p.colours,
            c.id AS category_id, c.name AS category_name, c.slug AS category_slug,
            ARRAY(
              SELECT extra.category_id::text FROM product_extra_categories AS extra
              WHERE extra.product_id = p.id
            ) AS extra_category_ids,
            p.product_price::text, p.unit, p.minimum_order_quantity,
            p.product_weight::text, p.product_weight_unit,
            p.length::text, p.width::text, p.height::text, p.burn_time_hours, p.care_instructions,
            p.seo_title, p.seo_description,
            COALESCE(pa.available_quantity, 0)::text AS available_quantity
     FROM products AS p
     JOIN categories AS c ON c.id = p.category_id
     LEFT JOIN product_availability AS pa ON pa.product_id = p.id
     WHERE ${publicProductWhere("AND c.is_active")}
     ORDER BY p.sort_order, p.created_at DESC, lower(p.name), p.id`,
  );
  return mapPublicProducts(result.rows);
}

export async function getPublicCategoryBySlug(
  slug: string,
): Promise<PublicCategoryPage | null> {
  const result = await db.query<PublicCategoryPage>(
    `SELECT id, name, slug, description
     FROM categories
     WHERE is_active
       AND slug = $1`,
    [slug],
  );
  return result.rows[0] ?? null;
}

export async function getPublicCategoryProducts(
  categorySlug: string,
): Promise<{ category: PublicCategoryPage; products: PublicProduct[] } | null> {
  const category = await getPublicCategoryBySlug(categorySlug);
  if (!category) return null;

  const result = await db.query<ProductRow>(
    `SELECT p.id, p.name, p.seo_slug, p.description, p.tags, p.colours,
            c.id AS category_id, c.name AS category_name, c.slug AS category_slug,
            p.product_price::text, p.unit, p.minimum_order_quantity,
            p.product_weight::text, p.product_weight_unit,
            p.length::text, p.width::text, p.height::text, p.burn_time_hours, p.care_instructions,
            p.seo_title, p.seo_description,
            COALESCE(pa.available_quantity, 0)::text AS available_quantity
     FROM products AS p
     JOIN categories AS c ON c.id = p.category_id
     LEFT JOIN product_availability AS pa ON pa.product_id = p.id
     WHERE ${publicProductWhere(`AND c.is_active AND ${listedInCategory("$1::uuid")}`)}
     ORDER BY p.sort_order, p.created_at DESC, lower(p.name), p.id`,
    [category.id],
  );
  return {
    category,
    products: await mapPublicProducts(result.rows),
  };
}

export async function getPublicProductBySlug(
  slug: string,
): Promise<PublicProduct | null> {
  const result = await db.query<ProductRow>(
    `SELECT p.id, p.name, p.seo_slug, p.description, p.tags, p.colours,
            c.id AS category_id, c.name AS category_name, c.slug AS category_slug,
            p.product_price::text, p.unit, p.minimum_order_quantity,
            p.product_weight::text, p.product_weight_unit,
            p.length::text, p.width::text, p.height::text, p.burn_time_hours, p.care_instructions,
            p.seo_title, p.seo_description,
            COALESCE(pa.available_quantity, 0)::text AS available_quantity
     FROM products AS p
     JOIN categories AS c ON c.id = p.category_id
     LEFT JOIN product_availability AS pa ON pa.product_id = p.id
     WHERE ${publicProductWhere("AND c.is_active AND (p.seo_slug = $1 OR p.id::text = $1)")}
     LIMIT 1`,
    [slug],
  );
  const products = await mapPublicProducts(result.rows);
  return products[0] ?? null;
}

// Used until the checkout catalog migrations are applied: the cart then reads
// the same published, available products as the product pages, without bulk tiers.
async function getBasicCartProducts(ids: string[]): Promise<PublicProduct[]> {
  if (!ids.length) return [];
  const result = await db.query<ProductRow>(
    `SELECT p.id, p.name, p.seo_slug, p.description, p.tags, p.colours,
            c.id AS category_id, c.name AS category_name, c.slug AS category_slug,
            p.product_price::text, p.unit, p.minimum_order_quantity,
            p.product_weight::text, p.product_weight_unit,
            p.length::text, p.width::text, p.height::text, p.burn_time_hours, p.care_instructions,
            p.seo_title, p.seo_description,
            COALESCE(pa.available_quantity, 0)::text AS available_quantity
     FROM products AS p
     JOIN categories AS c ON c.id = p.category_id
     LEFT JOIN product_availability AS pa ON pa.product_id = p.id
     WHERE ${publicProductWhere("AND c.is_active AND p.id = ANY($1::uuid[])")}
     ORDER BY p.created_at DESC, lower(p.name), p.id`,
    [ids],
  );
  return (await mapPublicProducts(result.rows)).map((product) => ({ ...product, bulkPricingTiers: [] }));
}

function isMissingCheckoutCatalog(error: unknown): boolean {
  // 42883: undefined_function, 42P01: undefined_table (migrations not yet applied).
  const code = (error as { code?: unknown } | null)?.code;
  return code === "42883" || code === "42P01";
}

export async function getPublicCartProducts(
  ids: string[],
): Promise<PublicProduct[]> {
  let products;
  try {
    products = await getCheckoutCatalog(db, ids);
  } catch (error) {
    if (!isMissingCheckoutCatalog(error)) throw error;
    return getBasicCartProducts(ids);
  }
  return products.map((product) => ({
    id: product.id, name: product.name, slug: product.slug, description: product.description,
    category: product.category, price: product.price, unit: product.unit,
    bulkPricingTiers: product.bulkPricingTiers,
    weight: product.weight, weightUnit: product.weightUnit,
    minimumOrderQuantity: product.minimumOrderQuantity, availableQuantity: product.availableQuantity,
    inStock: product.inStock, fragrances: product.fragrances, colours: product.colours, customisations: product.customisations,
    images: product.images.map((image) => {
      let url: string | null = null;
      try {
        url = getProductImageUrl(image.objectKey);
      } catch {
        url = null;
      }
      return { id: image.id, name: image.name, url };
    }),
  }));
}
