// The site's public code from Cloudflare Web Analytics. While it is empty, nothing is counted.
export const VISIT_COUNTER_TOKEN: string = "801db266f23c47468514f5be1e14b560";

// Admin is not a visit, and the other pages can have order details in their address.
const PRIVATE_PAGES = /^\/(admin|api|account|checkout|track-order)(\/|$)/;

// Only the real shop is counted, not practice copies.
export function countsVisit(hostname: string, pathname: string) {
  return hostname === "beaulakrafts.com" && !PRIVATE_PAGES.test(pathname);
}
