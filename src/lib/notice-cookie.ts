export const NOTICE_COOKIE = "beaulakrafts-notice";

// The cookie holds the policy version and when it was seen, such as "1.2026-12-17T10:00:00.000Z".
export const noticeSeen = (cookie: string | undefined, version: number) =>
  cookie?.startsWith(`${version}.`) ?? false;
