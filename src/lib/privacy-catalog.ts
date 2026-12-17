import "server-only";

import { revalidatePath } from "next/cache";
import { requireAdmin, requirePermission } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { PRIVACY_CONTENT_KEY, mergeStoredPrivacy, parsePrivacyInput } from "@/lib/privacy-policy";

// Saving changes the live page at once. Only an important change raises the version.
export async function savePrivacyPolicy(body: unknown) {
  await requireAdmin();
  await requirePermission("content.update");
  const { adminUserId } = await requirePermission("content.publish");
  const { important, notice, sections } = parsePrivacyInput(body);

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [PRIVACY_CONTENT_KEY]);
    const saved = await client.query<{ content: unknown }>(
      "SELECT content FROM website_content WHERE content_key = $1", [PRIVACY_CONTENT_KEY],
    );
    const version = mergeStoredPrivacy(saved.rows[0]?.content).version + (important ? 1 : 0);
    const updatedOn = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    await client.query(
      `INSERT INTO website_content
         (content_key, content_type, title, content, publication_status, updated_by, published_at)
       VALUES ($1, 'policy', 'Privacy Policy', $2::jsonb, 'published', $3, now())
       ON CONFLICT (content_key) DO UPDATE
         SET content = EXCLUDED.content, publication_status = 'published',
             updated_by = EXCLUDED.updated_by, updated_at = now(), published_at = now()`,
      [PRIVACY_CONTENT_KEY, JSON.stringify({ version, updatedOn, notice, sections }), adminUserId],
    );
    await client.query("COMMIT");
    revalidatePath("/", "layout");
    return { version, updatedOn };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
