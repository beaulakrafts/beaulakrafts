import { after } from "next/server";
import { isSameOrigin, originRejected } from "@/lib/admin-api";
import { checkoutRateLimitResponse } from "@/lib/checkout-rate-limit-response";
import { handleSendCode } from "@/lib/customer-account";
import { db } from "@/lib/db";
import { warnOwner } from "@/lib/owner-warning";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return originRejected();
  const limited = await checkoutRateLimitResponse(request, db, "codeEmail");
  if (limited) return limited;
  return handleSendCode(request, db, undefined, undefined, () => after(() => warnOwner("signInCodes")));
}
