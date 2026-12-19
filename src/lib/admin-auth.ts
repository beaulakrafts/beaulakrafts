import "server-only";

import { headers } from "next/headers";
import type { Account, Profile } from "next-auth";
import { getToken } from "next-auth/jwt";
import { db } from "./db";

export const ADMIN_SESSION_SECONDS = 24 * 60 * 60;

const ADMIN_USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AdminUserRow = {
  admin_user_id: string;
};

type ExistsRow = {
  allowed: boolean;
};

export class AdminAuthorizationError extends Error {
  constructor(readonly status: 401 | 403) {
    super(status === 401 ? "Authentication required." : "Admin access denied.");
    this.name = "AdminAuthorizationError";
  }
}

export async function findActiveAdminUserId(
  account: Account | null | undefined,
  profile: Profile | undefined,
): Promise<string | null> {
  if (
    !account ||
    account.provider !== "google" ||
    account.providerAccountId.trim().length === 0
  ) {
    return null;
  }

  const profileSubject = profile?.sub;
  if (
    profileSubject !== undefined &&
    (typeof profileSubject !== "string" ||
      profileSubject !== account.providerAccountId)
  ) {
    return null;
  }

  const result = await db.query<AdminUserRow>(
    `SELECT ai.admin_user_id
     FROM admin_identities AS ai
     JOIN admin_users AS au ON au.id = ai.admin_user_id
     WHERE ai.identity_provider = $1
       AND ai.provider_subject = $2
       AND au.status = 'active'`,
    [account.provider, account.providerAccountId],
  );

  if (result.rowCount !== 1) {
    return null;
  }

  return result.rows[0].admin_user_id;
}

async function getTokenAdminUserId(): Promise<string> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error("AUTH_SECRET is required for admin authorization.");
  }

  const token = await getToken({
    req: { headers: await headers() },
    secret,
    secureCookie: process.env.NODE_ENV === "production",
  });
  const adminUserId = token?.adminUserId;
  // Counted from the sign-in itself: the library renews its own dates on request.
  const signedInAt = typeof token?.signedInAt === "number" ? token.signedInAt : 0;

  if (
    Date.now() - signedInAt > ADMIN_SESSION_SECONDS * 1000 ||
    typeof adminUserId !== "string" ||
    !ADMIN_USER_ID_PATTERN.test(adminUserId)
  ) {
    throw new AdminAuthorizationError(401);
  }

  return adminUserId;
}

export async function requireAdmin(): Promise<{ adminUserId: string }> {
  const adminUserId = await getTokenAdminUserId();
  const result = await db.query<ExistsRow>(
    `SELECT EXISTS (
       SELECT 1
       FROM admin_users
       WHERE id = $1
         AND status = 'active'
     ) AS allowed`,
    [adminUserId],
  );

  if (result.rows[0]?.allowed !== true) {
    throw new AdminAuthorizationError(403);
  }

  return { adminUserId };
}

export async function hasPermission(permissionKey: string): Promise<boolean> {
  try {
    await requirePermission(permissionKey);
    return true;
  } catch (error) {
    if (error instanceof AdminAuthorizationError) return false;
    throw error;
  }
}

export async function getAdminAccess(): Promise<{
  displayName: string;
  permissions: string[];
}> {
  const adminUserId = await getTokenAdminUserId();
  const [permissions, user] = await Promise.all([
    db.query<{ permission_key: string }>(
      `SELECT DISTINCT ap.permission_key
       FROM admin_users AS au
       JOIN admin_user_roles AS aur ON aur.admin_user_id = au.id
       JOIN admin_role_permissions AS arp ON arp.role_id = aur.role_id
       JOIN admin_permissions AS ap ON ap.id = arp.permission_id
       WHERE au.id = $1 AND au.status = 'active'`,
      [adminUserId],
    ),
    db.query<{ display_name: string | null; email: string }>(
      `SELECT display_name, email FROM admin_users WHERE id = $1`,
      [adminUserId],
    ),
  ]);
  const row = user.rows[0];
  return {
    displayName: row?.display_name || row?.email || "Admin",
    permissions: permissions.rows.map((entry) => entry.permission_key),
  };
}

// Best effort: a missing database grant must never block a valid sign-in.
export async function recordAdminLogin(adminUserId: string): Promise<void> {
  try {
    await db.query(
      `UPDATE admin_users SET last_login_at = now() WHERE id = $1`,
      [adminUserId],
    );
  } catch (error) {
    console.warn(
      "Admin last login time could not be recorded.",
      (error as { code?: string } | null)?.code ?? "unknown",
    );
  }
}

export async function requirePermission(
  permissionKey: string,
): Promise<{ adminUserId: string }> {
  if (permissionKey.trim().length === 0) {
    throw new TypeError("permissionKey must not be empty.");
  }

  const adminUserId = await getTokenAdminUserId();
  const result = await db.query<ExistsRow>(
    `SELECT EXISTS (
       SELECT 1
       FROM admin_users AS au
       JOIN admin_user_roles AS aur ON aur.admin_user_id = au.id
       JOIN admin_roles AS ar ON ar.id = aur.role_id
       JOIN admin_role_permissions AS arp ON arp.role_id = ar.id
       JOIN admin_permissions AS ap ON ap.id = arp.permission_id
       WHERE au.id = $1
         AND au.status = 'active'
         AND ap.permission_key = $2
     ) AS allowed`,
    [adminUserId, permissionKey],
  );

  if (result.rows[0]?.allowed !== true) {
    throw new AdminAuthorizationError(403);
  }

  return { adminUserId };
}
