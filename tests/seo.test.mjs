import assert from "node:assert/strict";
import test from "node:test";
import { breadcrumbJsonLd, jsonLdText, photoDescription, pageMetadata, pageTitle, productJsonLd, shorten, siteJsonLd } from "../src/lib/seo.ts";

const product = {
  name: "Peony Candle", slug: "peony-candle", description: "", price: "149.00",
  availableQuantity: 3, minimumOrderQuantity: 1, images: [{ url: null }, { url: "https://photos.example/a.jpg" }],
};

test("titles carry the shop name and stay within 60 characters", () => {
  assert.equal(pageTitle("Peony Candle"), "Peony Candle | BeaulaKrafts");
  assert.equal(pageTitle("Mini Jar Bouquet (40ml) (Sage Green & Ivory)").length, 59);
  assert.equal(pageTitle("x".repeat(50)), "x".repeat(50));
});

test("long descriptions are cut at a word", () => {
  assert.equal(shorten("  Two\n lines "), "Two lines");
  const cut = shorten("candle ".repeat(40));
  assert.ok(cut.length <= 155 && cut.endsWith("candle…"));
  assert.ok(shorten("x".repeat(400)).length <= 155);
});

test("every page names one address on the main site", () => {
  const meta = pageMetadata({ title: "Shop", description: "All", path: "/shop" });
  assert.equal(meta.alternates.canonical, "https://beaulakrafts.com/shop");
  assert.equal(meta.openGraph.url, "https://beaulakrafts.com/shop");
});

test("product data shows the rupee price and whether it can be bought", () => {
  const data = productJsonLd(product);
  assert.deepEqual(data.image, ["https://photos.example/a.jpg"]);
  assert.equal("description" in data, false);
  assert.deepEqual([data.offers.price, data.offers.priceCurrency, data.offers.availability],
    ["149.00", "INR", "https://schema.org/InStock"]);
  assert.equal(productJsonLd({ ...product, minimumOrderQuantity: 5 }).offers.availability, "https://schema.org/OutOfStock");
});

test("the home page data names the site, and text can not close the script", () => {
  assert.deepEqual(siteJsonLd()["@graph"][0], {
    "@type": "WebSite", "@id": "https://beaulakrafts.com/#website", name: "BeaulaKrafts", url: "https://beaulakrafts.com/",
  });
  assert.equal(jsonLdText({ name: "</script>" }).includes("<"), false);
});

test("product data names its own page", () => {
  assert.equal(productJsonLd(product).url, `https://beaulakrafts.com/product/${product.slug}`);
});

test("the shop's details name its logo, contact and social pages, and leave out empty ones", () => {
  const shop = siteJsonLd({ email: "contact@beaulakrafts.com", phone: "+919000460042", sameAs: ["https://instagram.com/beaulakrafts", ""] })["@graph"][1];
  assert.equal(shop.logo, "https://beaulakrafts.com/icon.png");
  assert.equal(shop.email, "contact@beaulakrafts.com");
  assert.equal(shop.contactPoint.telephone, "+919000460042");
  assert.deepEqual(shop.sameAs, ["https://instagram.com/beaulakrafts"]);
  const bare = siteJsonLd()["@graph"][1];
  assert.equal("sameAs" in bare || "contactPoint" in bare || "email" in bare, false);
});

test("breadcrumbs number each step and give full addresses", () => {
  const trail = breadcrumbJsonLd([{ name: "Shop", path: "/shop" }, { name: "Jar Candles", path: "/category/jar-candles" }]);
  assert.equal(trail["@type"], "BreadcrumbList");
  assert.deepEqual(trail.itemListElement.map((step) => [step.position, step.name, step.item]), [
    [1, "Shop", "https://beaulakrafts.com/shop"],
    [2, "Jar Candles", "https://beaulakrafts.com/category/jar-candles"],
  ]);
});

test("a saved file name never becomes a photo description", () => {
  assert.equal(photoDescription("WhatsApp Image 2026-08-10 at 6.49.49 PM (2).jpeg"), "");
  assert.equal(photoDescription("file_000000003d5071fabd25aa9d27001e7a.png"), "");
  assert.equal(photoDescription(null), "");
  assert.equal(photoDescription(" Snowman wax sachet in a gold scarf "), "Snowman wax sachet in a gold scarf");
});
