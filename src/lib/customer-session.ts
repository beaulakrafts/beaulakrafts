import "server-only";

import { cookies } from "next/headers";
import { ACCOUNT_COOKIE, findAccount } from "@/lib/customer-account";
import { db } from "@/lib/db";

// The customer signed in on this device, if any.
export async function currentCustomer() {
  const token = (await cookies()).get(ACCOUNT_COOKIE)?.value;
  return token ? findAccount(db, token) : null;
}
