import "server-only";

import { revalidatePath } from "next/cache";
import { cache } from "react";
import { requireAdmin, requirePermission } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { LANDING_CONTENT_KEY, LANDING_PATH, mergeStoredLandingPages, parseLandingPages, type LandingPage } from "@/lib/landing-pages";

// Read once per page view. A database problem shows the starting drafts, which are all unpublished.
export const getLandingPages = cache(async (): Promise<LandingPage[]> => {
  try {
    const saved = await db.query<{ content: unknown }>(
      "SELECT content FROM website_content WHERE content_key = $1", [LANDING_CONTENT_KEY],
    );
    return mergeStoredLandingPages(saved.rows[0]?.content);
  } catch {
    return mergeStoredLandingPages(null);
  }
});

// Saves every page at once. Switching a page on or off needs the publish permission.
export async function saveLandingPages(body: unknown) {
  await requireAdmin();
  const { adminUserId } = await requirePermission("content.update");
  const pages = parseLandingPages(body);
  const before = await getLandingPages();
  const switched = pages.some((page) => page.published !== (before.find(({ slug }) => slug === page.slug)?.published ?? false))
    || before.some((page) => page.published && !pages.some(({ slug }) => slug === page.slug));
  if (switched) await requirePermission("content.publish");

  await db.query(
    `INSERT INTO website_content (content_key, content_type, title, content, publication_status, updated_by, published_at)
     VALUES ($1, 'landing_pages', 'Landing pages', $2::jsonb, 'published', $3, now())
     ON CONFLICT (content_key) DO UPDATE
       SET content = EXCLUDED.content, updated_by = EXCLUDED.updated_by, updated_at = now(), published_at = now()`,
    [LANDING_CONTENT_KEY, JSON.stringify({ pages }), adminUserId],
  );
  revalidatePath(LANDING_PATH, "layout");
  revalidatePath("/sitemap.xml");
  return { pages };
}
