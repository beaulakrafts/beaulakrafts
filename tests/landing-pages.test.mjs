import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_LANDING_PAGES,
  LandingPageError,
  hasConfirmNotes,
  mergeStoredLandingPages,
  parseLandingPages,
} from "../src/lib/landing-pages.ts";

const page = (extra = {}) => ({
  slug: "return-gifts",
  published: false,
  heading: "Return gifts",
  intro: "Small candles.",
  productIds: [],
  questions: [{ question: "Minimum?", answer: "25 pieces." }],
  whatsappText: "Hello",
  seoTitle: "",
  seoDescription: "",
  ...extra,
});

test("the starting drafts are all unpublished and pass their own checks", () => {
  assert.equal(DEFAULT_LANDING_PAGES.length, 3);
  assert.ok(DEFAULT_LANDING_PAGES.every(({ published }) => !published));
  assert.deepEqual(parseLandingPages({ pages: DEFAULT_LANDING_PAGES }), DEFAULT_LANDING_PAGES);
  assert.deepEqual(mergeStoredLandingPages(null), DEFAULT_LANDING_PAGES);
  assert.deepEqual(mergeStoredLandingPages({ pages: "broken" }), DEFAULT_LANDING_PAGES);
});

test("a page is saved trimmed, with each product once", () => {
  const id = "8f7c3a2e-1b4d-4c5e-9a6f-0d1e2f3a4b5c";
  const [saved] = parseLandingPages({ pages: [page({ heading: "  Return gifts ", productIds: [id, id] })] });
  assert.equal(saved.heading, "Return gifts");
  assert.deepEqual(saved.productIds, [id]);
  assert.equal(saved.showAllProducts, false);
});

test("a page can show every product, and older saved pages default to chosen products", () => {
  const [all] = parseLandingPages({ pages: [page({ showAllProducts: true })] });
  assert.equal(all.showAllProducts, true);
  const older = page();
  delete older.showAllProducts;
  assert.equal(parseLandingPages({ pages: [older] })[0].showAllProducts, false);
});

test("bad pages are refused", () => {
  for (const extra of [
    { slug: "Return Gifts" },
    { slug: "christmas" },
    { slug: "ab" },
    { heading: "" },
    { productIds: ["not-an-id"] },
    { questions: [{ question: "", answer: "x" }] },
    { seoDescription: "x".repeat(161) },
  ]) {
    assert.throws(() => parseLandingPages({ pages: [page(extra)] }), LandingPageError, JSON.stringify(extra));
  }
  assert.throws(() => parseLandingPages({ pages: [page(), page()] }), LandingPageError);
});

test("a page with a [CONFIRM] note stays a draft until it is filled in", () => {
  const unfinished = page({ questions: [{ question: "Order by?", answer: "[CONFIRM: date]" }] });
  assert.equal(hasConfirmNotes(unfinished), true);
  assert.doesNotThrow(() => parseLandingPages({ pages: [unfinished] }));
  assert.throws(() => parseLandingPages({ pages: [{ ...unfinished, published: true }] }), LandingPageError);
  assert.doesNotThrow(() => parseLandingPages({ pages: [page({ published: true })] }));
});
