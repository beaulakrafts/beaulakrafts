import "server-only";

import { cache } from "react";
import { db } from "@/lib/db";
import {
  DEFAULT_HOMEPAGE_CONTENT,
  mergeStoredContent,
  type HomepageContent,
} from "@/lib/content-validation";
import { DEFAULT_PRIVACY_POLICY, readPrivacyPolicy, type PrivacyPolicy } from "@/lib/privacy-policy";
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
