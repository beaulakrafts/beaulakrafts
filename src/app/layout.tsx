import type { Metadata } from "next";
import { DM_Sans, Outfit, Playfair_Display } from "next/font/google";
import { CartProvider } from "@/components/cart-provider";
import { VisitCounter } from "@/components/visit-counter";
import { getSeason } from "@/lib/public-content";
import { SITE_URL } from "@/lib/site-url";
import "./globals.css";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
});

const playfairDisplay = Playfair_Display({
  variable: "--font-playfair-display",
  subsets: ["latin"],
});

// Headings on the home page.
const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "BeaulaKrafts | Handmade Candles & Thoughtful Gifts",
  description:
    "Discover handmade soy candles, scented creations and thoughtful gifting from BeaulaKrafts.",
  openGraph: {
    title: "BeaulaKrafts | Handmade Candles & Thoughtful Gifts",
    description:
      "Handmade soy candles, scented creations and thoughtful gifting, made with care.",
    type: "website",
  },
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The theme only changes colours and decoration; see the [data-theme] rules in globals.css.
  const season = await getSeason();
  return (
    <html lang="en" data-theme={season?.theme} className={`${dmSans.variable} ${playfairDisplay.variable} ${outfit.variable}`}>
      <body>
        <CartProvider>{children}</CartProvider>
        <VisitCounter />
      </body>
    </html>
  );
}
