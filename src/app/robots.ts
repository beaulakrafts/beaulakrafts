import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-url";

const disallow = ["/admin", "/api/", "/cart", "/checkout"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow },
      // Lets the shop appear in ChatGPT search. A crawler with its own group skips the one above.
      { userAgent: "OAI-SearchBot", allow: "/", disallow },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
