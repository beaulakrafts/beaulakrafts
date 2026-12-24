import "server-only";

import { cache } from "react";
import { db } from "@/lib/db";
import {
  DEFAULT_HOMEPAGE_CONTENT,
  mergeStoredContent,
  type HomepageContent,
} from "@/lib/content-validation";
import { getProductImageUrl } from "@/lib/product-media";
import { publicProductWhere } from "@/lib/public-product-filter";
import { DEFAULT_PRIVACY_POLICY, readPrivacyPolicy, type PrivacyPolicy } from "@/lib/privacy-policy";
import {
  CHRISTMAS_TAG,
  SEASON_CONTENT_KEY,
  indiaToday,
  mergeStoredSeason,
  seasonStatus,
  type ChristmasContent,
} from "@/lib/season";
import {
  DEFAULT_SETTINGS,
  SETTINGS_SECTIONS,
  mergeStoredSettings,
  type StoreSettings,
} from "@/lib/settings-validation";

export const HOMEPAGE_CONTENT_KEY = "homepage";
export const HOMEPAGE_DRAFT_KEY = "homepage.draft";

// The storefront must keep rendering if content or settings cannot be read,
// so failures fall back to the built-in defaults.
// Cached for one page view, because the top bar and the home page both read it.
export const getHomepageContent = cache(async (): Promise<HomepageContent> => {
  try {
    const result = await db.query<{ content: unknown }>(
      `SELECT content FROM website_content
       WHERE content_key = $1 AND publication_status = 'published'`,
      [HOMEPAGE_CONTENT_KEY],
    );
    return result.rowCount === 1
      ? mergeStoredContent(result.rows[0].content)
      : DEFAULT_HOMEPAGE_CONTENT;
  } catch {
    return DEFAULT_HOMEPAGE_CONTENT;
  }
});

// The photo chosen for the home page hero, or null to use a bestseller's photo.
export async function getHomepageHeroImageUrl(imageId: string): Promise<string | null> {
  if (!imageId) return null;
  try {
    const photo = await db.query<{ object_key: string }>(
      "SELECT object_key FROM media_assets WHERE id = $1",
      [imageId],
    );
    return photo.rows[0] ? getProductImageUrl(photo.rows[0].object_key) : null;
  } catch {
    return null;
  }
}

export type Season = {
  theme: "christmas";
  christmas: ChristmasContent;
  today: string;
  // Whether a product marked as a Christmas gift can be bought right now.
  hasGifts: boolean;
  heroImageUrl: string | null;
};

// The season showing today, or null for the normal shop.
export const getSeason = cache(async (): Promise<Season | null> => {
  try {
    const saved = await db.query<{ content: unknown; object_key: string | null }>(
      `SELECT w.content, ma.object_key
       FROM website_content AS w
       LEFT JOIN website_content_media AS m
         ON m.website_content_id = w.id AND m.slot_key = 'hero'
       LEFT JOIN media_assets AS ma ON ma.id = m.media_asset_id
       WHERE w.content_key = $1 AND w.publication_status = 'published'`,
      [SEASON_CONTENT_KEY],
    );
    const settings = mergeStoredSeason(saved.rows[0]?.content);
    const today = indiaToday();
    if (settings.theme === "default" || seasonStatus(settings, today) !== "on") return null;
    const gifts = await db.query(
      `SELECT 1
       FROM products AS p
       JOIN categories AS c ON c.id = p.category_id
       JOIN product_availability AS pa ON pa.product_id = p.id
       WHERE ${publicProductWhere("AND c.is_active AND $1 = ANY(p.tags)")}
       LIMIT 1`,
      [CHRISTMAS_TAG],
    );
    const key = saved.rows[0].object_key;
    return {
      theme: settings.theme,
      christmas: settings.christmas,
      today,
      hasGifts: gifts.rows.length > 0,
      heroImageUrl: key ? getProductImageUrl(key) : null,
    };
  } catch {
    return null;
  }
});

export const getPrivacyPolicy = cache(async (): Promise<PrivacyPolicy> => {
  try {
    return await readPrivacyPolicy(db);
  } catch {
    return DEFAULT_PRIVACY_POLICY;
  }
});

// Cached for one page view, because several parts of a page read it.
export const getStoreSettings = cache(async (): Promise<StoreSettings> => {
  try {
    const result = await db.query<{ setting_key: string; value: unknown }>(
      `SELECT setting_key, value FROM store_settings
       WHERE setting_key = ANY($1::text[])`,
      [[...SETTINGS_SECTIONS]],
    );
    return mergeStoredSettings(
      Object.fromEntries(result.rows.map((row) => [row.setting_key, row.value])),
    );
  } catch {
    return DEFAULT_SETTINGS;
  }
});
