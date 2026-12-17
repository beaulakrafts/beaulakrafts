"use server";

import { cookies } from "next/headers";
import { NOTICE_COOKIE } from "@/lib/notice-cookie";
import { getPrivacyPolicy } from "@/lib/public-content";

const YEAR = 60 * 60 * 24 * 365;

// Set by the server, because Safari deletes cookies set by page scripts after a week.
export async function dismissCookieNotice() {
  const { version } = await getPrivacyPolicy();
  (await cookies()).set(NOTICE_COOKIE, `${version}.${new Date().toISOString()}`, {
    httpOnly: true,
    maxAge: YEAR,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}
