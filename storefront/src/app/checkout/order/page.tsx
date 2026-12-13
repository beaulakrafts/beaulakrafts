import { GuestShipping } from "@/components/guest-shipping";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default function GuestOrderPage() {
  return <GuestShipping checkoutEnabled={false} />;
}
