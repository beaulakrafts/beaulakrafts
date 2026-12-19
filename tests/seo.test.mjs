import assert from "node:assert/strict";
import test from "node:test";
import { jsonLdText, pageMetadata, pageTitle, productJsonLd, shorten, siteJsonLd } from "../src/lib/seo.ts";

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
