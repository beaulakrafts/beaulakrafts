import type { Metadata } from "next";
import { DM_Sans, Playfair_Display } from "next/font/google";
import { CartProvider } from "@/components/cart-provider";
import "./globals.css";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
});

const playfairDisplay = Playfair_Display({
  variable: "--font-playfair-display",
  subsets: ["latin"],
});

export const metadata: Metadata = {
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

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${dmSans.variable} ${playfairDisplay.variable}`}>
      <body>
        <CartProvider>{children}</CartProvider>
      </body>
    </html>
  );
}
