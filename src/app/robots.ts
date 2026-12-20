import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-url";

const disallow = ["/account", "/admin", "/api/", "/cart", "/checkout"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow },
      // Lets the shop appear in ChatGPT search. A crawler with its own group skips the one above.
      { userAgent: "OAI-SearchBot", allow: "/", disallow },
      // Asks OpenAI not to train on the shop. ChatGPT search does not depend on this one.
      { userAgent: "GPTBot", disallow: "/" },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
