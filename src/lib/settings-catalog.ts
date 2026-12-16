import "server-only";

import { revalidatePath } from "next/cache";
import {
  AdminAuthorizationError,
  requireAdmin,
  requirePermission,
} from "@/lib/admin-auth";
import { db } from "@/lib/db";
import {
  DEFAULT_SETTINGS,
  SettingsValidationError,
  mergeStoredSettings,
  parseSettingsSection,
  type StoreSettings,
} from "@/lib/settings-validation";

export type SettingsData = {
  settings: StoreSettings;
  canManage: boolean;
  usingDefaults: boolean;
  tableMissing: boolean;
  defaultLocation: { code: string; name: string } | null;
  admin: { name: string; email: string; roles: string[] };
};

async function canManageSettings() {
  try {
    await requirePermission("settings.manage");
    return true;
  } catch (error) {
    if (error instanceof AdminAuthorizationError) return false;
    throw error;
  }
}

export async function getSettingsData(): Promise<SettingsData> {
  await requireAdmin();
  const { adminUserId } = await requirePermission("settings.view");

  const [admin, location, canManage] = await Promise.all([
    db.query<{ display_name: string; email: string; roles: string[] }>(
      `SELECT au.display_name, au.email,
              COALESCE(array_agg(ar.name ORDER BY ar.name)
                FILTER (WHERE ar.name IS NOT NULL), '{}') AS roles
       FROM admin_users AS au
       LEFT JOIN admin_user_roles AS aur ON aur.admin_user_id = au.id
       LEFT JOIN admin_roles AS ar ON ar.id = aur.role_id
       WHERE au.id = $1
       GROUP BY au.id`,
      [adminUserId],
    ),
    db.query<{ code: string; name: string }>(
      `SELECT code, name FROM inventory_locations
       WHERE is_default AND is_active LIMIT 1`,
    ),
    canManageSettings(),
  ]);

  let settings = DEFAULT_SETTINGS;
  let tableMissing = false;
  let stored = 0;
  try {
    const rows = await db.query<{ setting_key: string; value: unknown }>(
      `SELECT setting_key, value FROM store_settings`,
    );
    stored = rows.rowCount ?? 0;
    settings = mergeStoredSettings(
      Object.fromEntries(rows.rows.map((r) => [r.setting_key, r.value])),
    );
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code !== "42P01" && code !== "42501") throw error;
    tableMissing = true;
  }

  const row = admin.rows[0];
  return {
    settings,
    canManage,
    usingDefaults: stored === 0,
    tableMissing,
    defaultLocation: location.rows[0] ?? null,
    admin: {
      name: row?.display_name ?? "",
      email: row?.email ?? "",
      roles: row?.roles ?? [],
    },
  };
}

export async function saveSettingsSection(body: unknown) {
  await requireAdmin();
  const { adminUserId } = await requirePermission("settings.manage");
  if (typeof body !== "object" || body === null) {
    throw new SettingsValidationError("The settings are invalid.");
  }
  const input = body as Record<string, unknown>;
  const parsed = parseSettingsSection(input.section, input.values);

  await db.query(
    `INSERT INTO store_settings (setting_key, value, updated_by)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (setting_key) DO UPDATE
       SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
    [parsed.section, JSON.stringify(parsed.values), adminUserId],
  );
  revalidatePath("/", "layout");
  return { section: parsed.section };
}

export function getSettingsApiError(error: unknown) {
  if (error instanceof AdminAuthorizationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof SettingsValidationError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof SyntaxError) {
    return { status: 400, message: "The request body must be valid JSON." };
  }
  const code = (error as { code?: string } | null)?.code;
  if (code === "42501" || code === "42P01") {
    return {
      status: 503,
      message: "The settings database changes have not been applied yet.",
    };
  }
  return { status: 500, message: "The settings could not be saved." };
}
