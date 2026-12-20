import { fetchCheckoutJson } from "./checkout-fetch.ts";

type AccountResult = { error: string; errors?: Record<string, string>; signedOut?: boolean; requestId?: string };

// The error is "" when it worked.
export async function accountRequest(action: string, body: Record<string, unknown> = {}): Promise<AccountResult> {
  try {
    const result = await fetchCheckoutJson(`/api/public/account/${action}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }, new AbortController().signal);
    if (result.ok) return { error: "", requestId: (result.data as { requestId?: string }).requestId };
    if (result.status === 503) return { error: "Accounts are not available right now. Please try again soon." };
    const { error, errors } = result.data as { error?: string; errors?: Record<string, string> };
    return {
      error: errors ? "Check the boxes marked below." : error || "Something went wrong. Please try again.",
      errors, signedOut: result.status === 401,
    };
  } catch {
    return { error: "We couldn't reach the shop. Please try again." };
  }
}
