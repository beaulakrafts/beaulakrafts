import { GuestShipping } from "@/components/guest-shipping";
import { isOnlineCheckoutEnabled } from "@/lib/checkout-flags";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

// Read the checkout flags on each request rather than at build time.
export const dynamic = "force-dynamic";

export default function GuestOrderPage() {
  return <GuestShipping checkoutEnabled={isOnlineCheckoutEnabled()} />;
}
