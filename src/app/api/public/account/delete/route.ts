import { isSameOrigin, originRejected } from "@/lib/admin-api";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { handleDeleteAccount } from "@/lib/customer-account";
import { db } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  const limited = await checkoutRateLimitResponse(request, db, "account");
  if (limited) return limited;
  return handleDeleteAccount(request, db);
}
