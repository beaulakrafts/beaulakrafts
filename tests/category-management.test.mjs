import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import {
  CategoryValidationError,
  careTipLines,
  parseCategoryInput,
  slugify,
} from "../src/lib/category-validation.ts";

const require = createRequire(import.meta.url);
const db = new PGlite({ extensions: { btree_gist } });

async function applyMigration(name, direction = "up") {
  const statements = [];
  require(`../migrations/${name}.js`)[direction]({
    sql: (statement) => statements.push(statement),
  });
  for (const statement of statements) await db.exec(statement);
}

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  await applyMigration("20261205225000_enable_btree_gist");
  await applyMigration("20261205225100_admin_catalog_foundation");
});

after(async () => {
  await db.close();
});

test("slugify builds storefront-safe slugs", () => {
  assert.equal(slugify("  Gift & Hampers! "), "gift-and-hampers");
  assert.equal(slugify("Café Candles"), "cafe-candles");
});

test("parseCategoryInput normalises and defaults fields", () => {
  assert.deepEqual(parseCategoryInput({ name: "  Jar Candles " }), {
    name: "Jar Candles",
    slug: "jar-candles",
    description: null,
    sortOrder: 0,
    isActive: true,
    coverImageId: null,
    careTips: null,
  });
  assert.equal(
    parseCategoryInput({ name: "A", coverImageId: "6F9619FF-8B86-4D01-B42D-00CF4FC964FF" }).coverImageId,
    "6f9619ff-8b86-4d01-b42d-00cf4fc964ff",
  );
  assert.equal(parseCategoryInput({ name: "A", coverImageId: "" }).coverImageId, null);
  assert.equal(
    parseCategoryInput({ name: "A", slug: "Custom-Slug", description: "  " })
      .slug,
    "custom-slug",
  );
});

test("parseCategoryInput rejects invalid input", () => {
  for (const body of [
    null,
    { name: "   " },
    { name: "A".repeat(101) },
    { name: "A", slug: "bad slug" },
    { name: "A", slug: "double--hyphen" },
    { name: "!!!" },
    { name: "A", sortOrder: -1 },
    { name: "A", sortOrder: 1.5 },
    { name: "A", sortOrder: "2" },
    { name: "A", isActive: "yes" },
    { name: "A", description: "x".repeat(1001) },
    { name: "A", coverImageId: "not-a-photo" },
    { name: "A", coverImageId: 5 },
    { name: "A", careTips: 5 },
    { name: "A", careTips: "x".repeat(1001) },
  ]) {
    assert.throws(() => parseCategoryInput(body), CategoryValidationError);
  }
});

test("care tips keep one tip per line and drop blank lines", () => {
  assert.equal(
    parseCategoryInput({ name: "A", careTips: "  Trim the wick \r\n\n  Burn 4 hours at most\n " }).careTips,
    "Trim the wick\nBurn 4 hours at most",
  );
  assert.equal(parseCategoryInput({ name: "A", careTips: " \n " }).careTips, null);
  assert.deepEqual(careTipLines("One\n\n Two "), ["One", "Two"]);
  assert.deepEqual(careTipLines(null), []);
});

test("the care tips migration adds the column for the shop and rolls back", async () => {
  await applyMigration("20261227120000_category_care_tips");
  const allowed = await db.query(
    "SELECT has_column_privilege('beaulakrafts_app', 'public.categories', 'care_tips', 'UPDATE') AS ok",
  );
  assert.equal(allowed.rows[0].ok, true);
  await db.query("INSERT INTO categories (name, slug, care_tips) VALUES ('Tips', 'tips', 'Trim the wick')");
  await assert.rejects(db.query("INSERT INTO categories (name, slug, care_tips) VALUES ('Long', 'long', $1)", ["x".repeat(1001)]));
  await db.query("DELETE FROM categories WHERE slug = 'tips'");
  await applyMigration("20261227120000_category_care_tips", "down");
  const column = await db.query(
    "SELECT 1 FROM information_schema.columns WHERE table_name = 'categories' AND column_name = 'care_tips'",
  );
  assert.equal(column.rows.length, 0);
});

test("database enforces unique names (case-insensitive) and slugs", async () => {
  await db.query(
    "INSERT INTO categories (name, slug) VALUES ('Jar Candles', 'jar-candles')",
  );
  await assert.rejects(
    db.query("INSERT INTO categories (name, slug) VALUES (' jar candles ', 'other')"),
    (error) => error.constraint === "categories_name_ci_uq",
  );
  await assert.rejects(
    db.query("INSERT INTO categories (name, slug) VALUES ('Other', 'jar-candles')"),
    (error) => error.constraint === "categories_slug_ci_uq",
  );
});

test("category grant migration applies and rolls back", async () => {
  const privilege = async (kind) =>
    (
      await db.query(
        `SELECT has_table_privilege('beaulakrafts_app', 'public.categories', $1) AS allowed`,
        [kind],
      )
    ).rows[0].allowed;

  await applyMigration("20261212000000_grant_app_category_management");
  assert.equal(await privilege("INSERT"), true);
  assert.equal(await privilege("DELETE"), false);

  await applyMigration("20261212000000_grant_app_category_management", "down");
  assert.equal(await privilege("INSERT"), false);
});
