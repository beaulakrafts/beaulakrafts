import "server-only";

import { requireAdmin, requirePermission } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { EMAIL_CONTENT_KEY, parseEmailContent } from "@/lib/email-content";

// Saving changes the next emails at once.
export async function saveEmailContent(body: unknown) {
  await requireAdmin();
  await requirePermission("content.update");
  const { adminUserId } = await requirePermission("content.publish");
  const content = parseEmailContent(body);
  await db.query(
    `INSERT INTO website_content
       (content_key, content_type, title, content, publication_status, updated_by, published_at)
     VALUES ($1, 'email', 'Customer emails', $2::jsonb, 'published', $3, now())
     ON CONFLICT (content_key) DO UPDATE
       SET content = EXCLUDED.content, publication_status = 'published',
           updated_by = EXCLUDED.updated_by, updated_at = now(), published_at = now()`,
    [EMAIL_CONTENT_KEY, JSON.stringify(content), adminUserId],
  );
  return content;
}
