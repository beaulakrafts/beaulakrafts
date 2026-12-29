import "server-only";

import { revalidatePath } from "next/cache";
import {
  AdminAuthorizationError,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import {
  ContentValidationError,
  mergeStoredContent,
  parseHomepageContent,
  type HomepageContent,
} from "@/lib/content-validation";
import { db } from "@/lib/db";
import { PrivacyPolicyError } from "@/lib/privacy-policy";
import { LandingPageError } from "@/lib/landing-pages";
import { getProductImageUrl } from "@/lib/product-media";
import {
  HOMEPAGE_CONTENT_KEY,
  HOMEPAGE_DRAFT_KEY,
} from "@/lib/public-content";
import { getActiveCategories, getPublicProducts } from "@/lib/public-catalog";

export type ContentEditorData = {
  live: HomepageContent;
  hasPublished: boolean;
  publishedAt: string | null;
  draft: HomepageContent | null;
  draftUpdatedAt: string | null;
  hasUnpublishedChanges: boolean;
  categories: { id: string; name: string }[];
  products: { id: string; name: string }[];
  canUpdate: boolean;
  canPublish: boolean;
  // The hero photos chosen in the draft, or else in the live content.
  heroImageUrl: string | null;
  heroMobileImageUrl: string | null;
};

type Queryable = Pick<typeof db, "query">;

async function findPhotoUrl(client: Queryable, imageId: string) {
  if (!imageId) return null;
  const photo = await client.query<{ object_key: string }>(
    "SELECT object_key FROM media_assets WHERE id = $1",
    [imageId],
  );
  return photo.rows[0] ? getProductImageUrl(photo.rows[0].object_key) : null;
}

// These links stop the hero photos being deleted from Images while in use.
async function linkHeroPhotos(client: Queryable, contentId: string, hero: HomepageContent["hero"]) {
  await client.query(
    "DELETE FROM website_content_media WHERE website_content_id = $1 AND slot_key IN ('hero', 'hero-mobile')",
    [contentId],
  );
  for (const [slot, imageId] of [["hero", hero.imageId], ["hero-mobile", hero.mobileImageId]]) {
    if (!imageId) continue;
    await client.query(
      `INSERT INTO website_content_media (website_content_id, media_asset_id, slot_key)
       VALUES ($1, $2, $3)`,
      [contentId, imageId, slot],
    );
  }
}

async function hasPermission(key: string) {
  try {
    await requirePermission(key);
    return true;
  } catch (error) {
    if (error instanceof AdminAuthorizationError) return false;
    throw error;
  }
}

// For the Emails and Privacy Policy pages, where saving publishes at once.
export async function canEditContent() {
  await requireAdmin();
  await requirePermission("content.view");
  const allowed = await Promise.all([hasPermission("content.update"), hasPermission("content.publish")]);
  return allowed.every(Boolean);
}

export async function getContentEditorData(): Promise<ContentEditorData> {
  await requireAdmin();
  await requirePermission("content.view");

  const [rows, categories, products, canUpdate, canPublish] = await Promise.all([
    db.query<{
      content_key: string;
      content: unknown;
      published_at: Date | null;
      updated_at: Date;
    }>(
      `SELECT content_key, content, published_at, updated_at
       FROM website_content WHERE content_key = ANY($1::text[])`,
      [[HOMEPAGE_CONTENT_KEY, HOMEPAGE_DRAFT_KEY]],
    ),
    getActiveCategories(),
    getPublicProducts(),
    hasPermission("content.update"),
    hasPermission("content.publish"),
  ]);

  const liveRow = rows.rows.find((row) => row.content_key === HOMEPAGE_CONTENT_KEY);
  const draftRow = rows.rows.find((row) => row.content_key === HOMEPAGE_DRAFT_KEY);
  const live = mergeStoredContent(liveRow?.content);
  const draft = draftRow ? mergeStoredContent(draftRow.content) : null;
  const shownHero = (draft ?? live).hero;
  const [heroImageUrl, heroMobileImageUrl] = await Promise.all([
    findPhotoUrl(db, shownHero.imageId),
    findPhotoUrl(db, shownHero.mobileImageId),
  ]);

  return {
    live,
    hasPublished: Boolean(liveRow),
    publishedAt: liveRow?.published_at?.toISOString() ?? null,
    draft,
    draftUpdatedAt: draftRow?.updated_at.toISOString() ?? null,
    hasUnpublishedChanges:
      draft !== null && JSON.stringify(draft) !== JSON.stringify(live),
    categories: categories.map((c) => ({ id: c.id, name: c.name })),
    products: products.map((p) => ({ id: p.id, name: p.name })),
    canUpdate,
    canPublish,
    heroImageUrl,
    heroMobileImageUrl,
  };
}

async function assertSelectionsExist(content: HomepageContent, client: Queryable = db) {
  const [categories, products] = await Promise.all([
    getActiveCategories(),
    getPublicProducts(),
  ]);
  const categoryIds = new Set(categories.map((c) => c.id.toLowerCase()));
  const productIds = new Set(products.map((p) => p.id.toLowerCase()));
  if (!content.collections.categoryIds.every((id) => categoryIds.has(id.toLowerCase()))) {
    throw new ContentValidationError(
      "A selected category is no longer active. Refresh the page and try again.",
      409,
    );
  }
  if (!content.bestsellers.productIds.every((id) => productIds.has(id.toLowerCase()))) {
    throw new ContentValidationError(
      "A selected product is no longer published. Refresh the page and try again.",
      409,
    );
  }
  for (const imageId of [content.hero.imageId, content.hero.mobileImageId]) {
    if (imageId && !(await findPhotoUrl(client, imageId))) {
      throw new ContentValidationError(
        "A hero photo was deleted from Images. Choose another photo.",
        409,
      );
    }
  }
}

export async function saveHomepageDraft(body: unknown) {
  await requireAdmin();
  const { adminUserId } = await requirePermission("content.update");
  const content = parseHomepageContent(body);

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await assertSelectionsExist(content, client);
    const saved = await client.query<{ id: string }>(
      `INSERT INTO website_content
         (content_key, content_type, title, content, publication_status, updated_by)
       VALUES ($1, 'homepage', 'Homepage draft', $2::jsonb, 'draft', $3)
       ON CONFLICT (content_key) DO UPDATE
         SET content = EXCLUDED.content, updated_by = EXCLUDED.updated_by,
             updated_at = now()
       RETURNING id`,
      [HOMEPAGE_DRAFT_KEY, JSON.stringify(content), adminUserId],
    );
    await linkHeroPhotos(client, saved.rows[0].id, content.hero);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { saved: true };
}

// Publishing is the only path that changes what the storefront shows.
export async function publishHomepageDraft() {
  await requireAdmin();
  await requirePermission("content.update");
  const { adminUserId } = await requirePermission("content.publish");

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const draft = await client.query<{ content: unknown }>(
      `SELECT content FROM website_content WHERE content_key = $1 FOR UPDATE`,
      [HOMEPAGE_DRAFT_KEY],
    );
    if (draft.rowCount !== 1) {
      throw new ContentValidationError("Save a draft before publishing.", 409);
    }
    const content = parseHomepageContent(draft.rows[0].content);
    await assertSelectionsExist(content, client);

    const published = await client.query<{ id: string }>(
      `INSERT INTO website_content
         (content_key, content_type, title, content, publication_status,
          updated_by, published_at)
       VALUES ($1, 'homepage', 'Homepage', $2::jsonb, 'published', $3, now())
       ON CONFLICT (content_key) DO UPDATE
         SET content = EXCLUDED.content, publication_status = 'published',
             updated_by = EXCLUDED.updated_by, updated_at = now(),
             published_at = now()
       RETURNING id`,
      [HOMEPAGE_CONTENT_KEY, JSON.stringify(content), adminUserId],
    );
    await linkHeroPhotos(client, published.rows[0].id, content.hero);
    await client.query("COMMIT");
    revalidatePath("/", "layout");
    return { published: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function getContentApiError(error: unknown) {
  if (error instanceof AdminAuthorizationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof ContentValidationError || error instanceof PrivacyPolicyError || error instanceof LandingPageError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof SyntaxError) {
    return { status: 400, message: "The request body must be valid JSON." };
  }
  if ((error as { code?: string } | null)?.code === "42501") {
    return {
      status: 503,
      message:
        "The application database role does not have permission to manage website content.",
    };
  }
  return { status: 500, message: "The website content could not be saved." };
}
