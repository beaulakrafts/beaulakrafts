import "server-only";

import { revalidatePath } from "next/cache";
import { AdminAuthorizationError, requireAdmin, requirePermission } from "@/lib/admin-auth";
import { ContentValidationError } from "@/lib/content-validation";
import { db } from "@/lib/db";
import { getProductImageUrl } from "@/lib/product-media";
import { CHRISTMAS_TAG, SEASON_CONTENT_KEY, mergeStoredSeason, parseSeason } from "@/lib/season";

async function canEditSeason() {
  try {
    await requirePermission("content.update");
    await requirePermission("content.publish");
    return true;
  } catch (error) {
    if (error instanceof AdminAuthorizationError) return false;
    throw error;
  }
}

export async function getSeasonEditorData() {
  await requireAdmin();
  await requirePermission("content.view");
  const [saved, tagged, canEdit] = await Promise.all([
    db.query<{ content: unknown }>(
      "SELECT content FROM website_content WHERE content_key = $1", [SEASON_CONTENT_KEY],
    ),
    db.query<{ name: string }>(
      "SELECT name FROM products WHERE removed_at IS NULL AND $1 = ANY(tags) ORDER BY lower(name)",
      [CHRISTMAS_TAG],
    ),
    canEditSeason(),
  ]);
  const settings = mergeStoredSeason(saved.rows[0]?.content);
  const { imageId } = settings.christmas.hero;
  const photo = imageId
    ? await db.query<{ object_key: string }>("SELECT object_key FROM media_assets WHERE id = $1", [imageId])
    : null;
  return {
    settings,
    canEdit,
    tagged: tagged.rows.map(({ name }) => name),
    heroImageUrl: photo?.rows[0] ? getProductImageUrl(photo.rows[0].object_key) : null,
  };
}

// Saving changes the live shop at once, within the chosen dates.
export async function saveSeason(body: unknown) {
  await requireAdmin();
  await requirePermission("content.update");
  const { adminUserId } = await requirePermission("content.publish");
  const settings = parseSeason(body);
  const { imageId } = settings.christmas.hero;

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    if (imageId) {
      const photo = await client.query("SELECT id FROM media_assets WHERE id = $1", [imageId]);
      if (photo.rows.length !== 1) {
        throw new ContentValidationError("The hero photo was deleted. Choose another.", 409);
      }
    }
    const saved = await client.query<{ id: string }>(
      `INSERT INTO website_content
         (content_key, content_type, title, content, publication_status, updated_by, published_at)
       VALUES ($1, 'season', 'Seasonal theme', $2::jsonb, 'published', $3, now())
       ON CONFLICT (content_key) DO UPDATE
         SET content = EXCLUDED.content, publication_status = 'published',
             updated_by = EXCLUDED.updated_by, updated_at = now(), published_at = now()
       RETURNING id`,
      [SEASON_CONTENT_KEY, JSON.stringify(settings), adminUserId],
    );
    // This link stops the photo being deleted from Images while it is in use.
    await client.query("DELETE FROM website_content_media WHERE website_content_id = $1", [saved.rows[0].id]);
    if (imageId) {
      await client.query(
        `INSERT INTO website_content_media (website_content_id, media_asset_id, slot_key)
         VALUES ($1, $2, 'hero')`,
        [saved.rows[0].id, imageId],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  revalidatePath("/", "layout");
  return settings;
}
