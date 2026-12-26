import "server-only";

import { revalidatePath } from "next/cache";
import { cache } from "react";
import { requireAdmin, requirePermission } from "@/lib/admin-auth";
import { ContentValidationError } from "@/lib/content-validation";
import { db } from "@/lib/db";
import {
  MENU_CONTENT_KEY, parseMenuContent, readMenuContent, resolveMenu, type MenuContent, type MenuLink,
} from "@/lib/menu-content";
import type { PublicCategory } from "@/lib/public-catalog";

// Read once per page view, because the header draws the menu twice.
const savedMenu = cache(() => readMenuContent(db));

export async function getStorefrontMenu(categories: PublicCategory[]): Promise<MenuLink[]> {
  return resolveMenu(await savedMenu(), categories);
}

// Saving changes the live menu at once.
export async function saveMenuContent(body: unknown): Promise<MenuContent> {
  await requireAdmin();
  await requirePermission("content.update");
  const { adminUserId } = await requirePermission("content.publish");
  const content = parseMenuContent(body);

  const ids = [...new Set(content.items.flatMap((item) => [item, ...item.children])
    .filter((item) => item.kind === "category").map((item) => item.target.toLowerCase()))];
  if (ids.length) {
    const found = await db.query<{ id: string }>("SELECT id FROM categories WHERE id = ANY($1::uuid[])", [ids]);
    if (found.rows.length !== ids.length) {
      throw new ContentValidationError("A category in the menu no longer exists. Remove it and save again.");
    }
  }

  await db.query(
    `INSERT INTO website_content
       (content_key, content_type, title, content, publication_status, updated_by, published_at)
     VALUES ($1, 'menu', 'Top menu', $2::jsonb, 'published', $3, now())
     ON CONFLICT (content_key) DO UPDATE
       SET content = EXCLUDED.content, publication_status = 'published',
           updated_by = EXCLUDED.updated_by, updated_at = now(), published_at = now()`,
    [MENU_CONTENT_KEY, JSON.stringify(content), adminUserId],
  );
  revalidatePath("/", "layout");
  return content;
}
