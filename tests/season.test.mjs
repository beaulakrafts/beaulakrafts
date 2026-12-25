import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { ContentValidationError } from "../src/lib/content-validation.ts";
import { deleteImageRecord } from "../src/lib/image-library-core.ts";
import { parseProductInput } from "../src/lib/product-input.ts";
import {
  DEFAULT_SEASON,
  indiaToday,
  mergeStoredSeason,
  parseSeason,
  seasonStatus,
  withOrderDate,
} from "../src/lib/season.ts";

const require = createRequire(import.meta.url);
const clone = () => structuredClone(DEFAULT_SEASON);

test("the shop starts on the default theme and unreadable settings keep it there", () => {
  assert.deepEqual(parseSeason(clone()), DEFAULT_SEASON);
  assert.equal(seasonStatus(DEFAULT_SEASON, "2026-12-20"), "off");
  for (const stored of [undefined, null, "x", { theme: "easter" }, { theme: "christmas", endsOn: "soon" }]) {
    assert.deepEqual(mergeStoredSeason(stored), DEFAULT_SEASON);
  }
  const partial = mergeStoredSeason({ theme: "christmas", christmas: { hero: { heading: "Mine" } } });
  assert.equal(partial.christmas.hero.heading, "Mine");
  // Settings saved before the banner had a switch keep it off.
  assert.equal(partial.christmas.hero.visible, false);
  assert.equal(partial.christmas.hero.buttonText, "Shop Christmas gifts");
});

test("a theme switches on and off by whole days in India", () => {
  const season = { ...clone(), theme: "christmas", startsOn: "2026-12-19", endsOn: "2026-12-26" };
  assert.deepEqual(
    ["2026-12-18", "2026-12-19", "2026-12-26", "2026-12-27"].map((today) => seasonStatus(season, today)),
    ["waiting", "on", "on", "ended"],
  );
  assert.equal(seasonStatus({ ...season, startsOn: "", endsOn: "" }, "2027-06-01"), "on");
  // Midnight in India is 18:30 the evening before in UTC.
  assert.equal(indiaToday(new Date("2026-12-26T18:29:59Z")), "2026-12-26");
  assert.equal(indiaToday(new Date("2026-12-26T18:30:00Z")), "2026-12-27");
});

test("order-by lines show only while that date is still to come", () => {
  const line = "Order by {date} for delivery before Christmas";
  assert.equal(withOrderDate(line, "2026-12-20", "2026-12-20"), "Order by 20 December for delivery before Christmas");
  assert.equal(withOrderDate(line, "2026-12-20", "2026-12-21"), "");
  assert.equal(withOrderDate(line, "", "2026-12-18"), "");
  assert.equal(withOrderDate("Plain", "", "2026-12-18"), "Plain");
});

test("seasonal content is validated", () => {
  const cases = [
    (s) => { s.theme = "toString"; },
    (s) => { s.startsOn = "2026-12-26"; s.endsOn = "2026-12-20"; },
    (s) => { s.endsOn = "2026-02-31"; },
    (s) => { s.christmas.orderBy = "20 December"; },
    (s) => { s.christmas.messages = []; },
    (s) => { s.christmas.messages[0].href = "javascript:alert(1)"; },
    (s) => { s.christmas.hero.heading = " "; },
    (s) => { s.christmas.hero.imageId = "photo"; },
    // A chosen photo needs a description for people who cannot see it.
    (s) => { s.christmas.hero.imageId = "3f2b8c1e-9d4a-4b6e-8a1c-2d7e5f9a0b11"; },
    (s) => { s.christmas.gifting.visible = "yes"; },
    (s) => { s.christmas.hero.visible = "yes"; },
  ];
  for (const change of cases) {
    const season = clone();
    change(season);
    assert.throws(() => parseSeason(season), ContentValidationError);
  }
});

test("products accept only known tags", () => {
  const parse = (tags) => {
    const form = new FormData();
    form.set("product", JSON.stringify({
      name: "Peony", category: "Jar Candles", unit: "Piece", retailPrice: "249", status: "Active",
      images: [], fragranceNames: [], bulkPricingTiers: [], originalBulkPricingTierIds: [], tags,
      customisation: { fragrance: false, colour: false, personalisedLabels: false, packaging: false, customQuantities: false },
    }));
    return parseProductInput(form).tags;
  };
  assert.deepEqual(parse(undefined), []);
  assert.deepEqual(parse(["christmas", "christmas"]), ["christmas"]);
  assert.throws(() => parse(["sale"]), /tags/);
  assert.throws(() => parse("christmas"), /tags/);
});

test("the database change adds tags, and a hero photo in use cannot be deleted", async () => {
  const db = new PGlite({ extensions: { btree_gist } });
  const run = async (name, direction = "up") => {
    const statements = [];
    require(`../migrations/${name}.js`)[direction]({ sql: (statement) => statements.push(statement) });
    for (const statement of statements) await db.exec(statement);
  };
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const name of [
    "20261205225000_enable_btree_gist",
    "20261205225100_admin_catalog_foundation",
    "20261205225200_products_images_main_image",
    "20261205230000_website_content",
    "20261217200000_seasonal_theme",
    "20261225120000_photo_protection",
    "20261226120000_category_cover",
  ]) await run(name);

  const column = await db.query("SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'tags'");
  assert.equal(column.rows[0].is_nullable, "NO");
  const photo = (await db.query(
    "INSERT INTO media_assets (bucket_name, object_key, original_filename, content_type, byte_size) VALUES ('photos', 'products/a', 'a', 'image/jpeg', 10) RETURNING id",
  )).rows[0].id;
  const content = (await db.query(
    "INSERT INTO website_content (content_key, content_type, title, content, publication_status, published_at) VALUES ('season', 'season', 'Seasonal theme', '{}', 'published', now()) RETURNING id",
  )).rows[0].id;
  await db.exec("GRANT SELECT ON website_content_media TO beaulakrafts_app; SET ROLE beaulakrafts_app");
  await db.query("INSERT INTO website_content_media (website_content_id, media_asset_id, slot_key) VALUES ($1, $2, 'hero')", [content, photo]);
  await db.exec("RESET ROLE");
  await db.exec("ALTER TABLE products ADD COLUMN removed_at timestamptz");
  await assert.rejects(deleteImageRecord(db, photo), /used by/);
  await db.exec("SET ROLE beaulakrafts_app");
  await db.query("DELETE FROM website_content_media WHERE website_content_id = $1", [content]);
  await db.exec("RESET ROLE");
  await deleteImageRecord(db, photo);
  await run("20261217200000_seasonal_theme", "down");
  await db.close();
});

test("a product can be listed in extra categories, never twice in its main one", () => {
  const parse = (extraCategories) => {
    const form = new FormData();
    form.set("product", JSON.stringify({
      name: "Sachet", category: "Wax Sachets", extraCategories, unit: "Piece", retailPrice: "99", status: "Active",
      images: [], fragranceNames: [], bulkPricingTiers: [], originalBulkPricingTierIds: [],
      customisation: { fragrance: false, colour: false, personalisedLabels: false, packaging: false, customQuantities: false },
    }));
    return parseProductInput(form).extraCategories;
  };
  assert.deepEqual(parse(undefined), []);
  assert.deepEqual(parse([" Christmas Menu ", "Christmas Menu", "wax sachets"]), ["Christmas Menu"]);
  for (const bad of ["Christmas Menu", [""], [1]]) assert.throws(() => parse(bad), /extra categories/);
});
