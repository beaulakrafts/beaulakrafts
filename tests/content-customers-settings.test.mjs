import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import {
  ContentValidationError,
  DEFAULT_HOMEPAGE_CONTENT,
  mergeStoredContent,
  parseHomepageContent,
} from "../src/lib/content-validation.ts";
import {
  CUSTOMERS_PAGE_SIZE,
  escapeLike,
  normaliseCustomerEmail,
  parseCustomerFilters,
} from "../src/lib/customer-validation.ts";
import {
  DEFAULT_SETTINGS,
  SettingsValidationError,
  mergeStoredSettings,
  parseSettingsSection,
} from "../src/lib/settings-validation.ts";

import { shownAnnouncements } from "../src/lib/announcement-messages.ts";

const require = createRequire(import.meta.url);
const db = new PGlite({ extensions: { btree_gist } });
const migrations = [
  "20261205225000_enable_btree_gist",
  "20261205225100_admin_catalog_foundation",
  "20261205225200_products_images_main_image",
  "20261205230000_website_content",
];
const settingsMigration = "20261212040000_store_settings_and_permissions";
const grantMigration = "20261212040100_grant_app_content_settings";

async function applyMigration(name, direction = "up") {
  const statements = [];
  require(`../migrations/${name}.js`)[direction]({
    sql: (statement) => statements.push(statement),
  });
  for (const statement of statements) await db.exec(statement);
}

before(async () => {
  await db.exec("CREATE ROLE beaulakrafts_app");
  for (const name of migrations) await applyMigration(name);
});

after(async () => {
  await db.close();
});

const clone = () => structuredClone(DEFAULT_HOMEPAGE_CONTENT);
const uuid = "3f2b8c1e-9d4a-4b6e-8a1c-2d7e5f9a0b11";

test("homepage content defaults are valid and match the built-in storefront", () => {
  assert.deepEqual(parseHomepageContent(clone()), DEFAULT_HOMEPAGE_CONTENT);
  assert.equal(DEFAULT_HOMEPAGE_CONTENT.hero.heading, "A little warmth, made by hand.");
  assert.equal(DEFAULT_HOMEPAGE_CONTENT.promoBanner.visible, false);
});

test("homepage content validation rejects unsafe or incomplete content", () => {
  const cases = [
    (c) => { c.hero.heading = " "; },
    (c) => { c.hero.heading = "x".repeat(121); },
    (c) => { c.hero.eyebrow = "<script>"; },
    (c) => { c.promoBanner.visible = true; c.promoBanner.text = ""; },
    (c) => { c.promoBanner.ctaText = "Shop"; },
    (c) => { c.promoBanner.ctaText = "Shop"; c.promoBanner.ctaHref = "javascript:alert(1)"; },
    (c) => { c.promoBanner.ctaText = "Shop"; c.promoBanner.ctaHref = "//evil.example"; },
    (c) => { c.collections.categoryIds = ["not-a-uuid"]; },
    (c) => { c.collections.categoryIds = [uuid, uuid]; },
    (c) => { c.bestsellers.productIds = Array.from({ length: 9 }, (_, i) => `3f2b8c1e-9d4a-4b6e-8a1c-2d7e5f9a0b${10 + i}`); },
    (c) => { c.sectionOrder = ["collections", "collections", "instagram"]; },
    (c) => { c.sectionOrder = ["collections"]; },
    (c) => { c.story.text = " "; },
  ];
  for (const mutate of cases) {
    const content = clone();
    mutate(content);
    assert.throws(() => parseHomepageContent(content), ContentValidationError);
  }
  assert.throws(() => parseHomepageContent(null), ContentValidationError);

  const ok = clone();
  ok.promoBanner = { visible: true, text: " Sale ", ctaText: "Shop", ctaHref: "/shop" };
  ok.collections.categoryIds = [uuid];
  ok.sectionOrder = ["instagram", "collections", "bestsellers"];
  const parsed = parseHomepageContent(ok);
  assert.equal(parsed.promoBanner.text, "Sale");
  assert.equal(parsed.sectionOrder[0], "instagram");
});

test("homepage questions start hidden and are checked before saving", () => {
  assert.equal(DEFAULT_HOMEPAGE_CONTENT.faq.visible, false);
  assert.equal(DEFAULT_HOMEPAGE_CONTENT.faq.items.length, 7);

  const cases = [
    (c) => { c.faq.heading = " "; },
    (c) => { c.faq.items[0].question = " "; },
    (c) => { c.faq.items[0].answer = " "; },
    (c) => { c.faq.items[0].answer = "x".repeat(601); },
    (c) => { c.faq.items[0].answer = "<b>hi</b>"; },
    (c) => { c.faq.items[0].href = "javascript:alert(1)"; },
    (c) => { c.faq.items[0].href = "//evil.example"; },
    (c) => { c.faq.items = Array.from({ length: 11 }, () => ({ question: "Q", answer: "A", href: "" })); },
    (c) => { c.faq.visible = true; c.faq.items = []; },
    (c) => { delete c.faq; },
  ];
  for (const mutate of cases) {
    const content = clone();
    mutate(content);
    assert.throws(() => parseHomepageContent(content), ContentValidationError);
  }

  const ok = clone();
  ok.faq.visible = true;
  ok.faq.items = [{ question: " Gift wrap? ", answer: " Yes. ", href: "/shop" }];
  assert.deepEqual(parseHomepageContent(ok).faq.items, [{ question: "Gift wrap?", answer: "Yes.", href: "/shop" }]);

  // Hidden with no questions is fine.
  const empty = clone();
  empty.faq.items = [];
  assert.deepEqual(parseHomepageContent(empty).faq.items, []);
});

test("content saved before the questions existed still loads, with them hidden", () => {
  const old = clone();
  delete old.faq;
  old.hero.heading = "Saved earlier";
  const merged = mergeStoredContent(old);
  assert.equal(merged.hero.heading, "Saved earlier");
  assert.equal(merged.faq.visible, false);
  assert.equal(merged.faq.items.length, 7);
});

test("the hero photo needs a valid Images id and a description", () => {
  const cases = [
    (c) => { c.hero.imageId = "not-a-uuid"; },
    (c) => { c.hero.imageId = uuid; c.hero.imageAlt = " "; },
    (c) => { c.hero.imageId = uuid; c.hero.imageAlt = "x".repeat(161); },
    (c) => { c.hero.imageId = uuid; c.hero.imageAlt = "<b>Candles</b>"; },
  ];
  for (const mutate of cases) {
    const content = clone();
    mutate(content);
    assert.throws(() => parseHomepageContent(content), ContentValidationError);
  }
  const ok = clone();
  ok.hero.imageId = uuid;
  ok.hero.imageAlt = " Lavender candle bouquet ";
  assert.deepEqual(
    [parseHomepageContent(ok).hero.imageId, parseHomepageContent(ok).hero.imageAlt],
    [uuid, "Lavender candle bouquet"],
  );
  // A description left over without a photo is dropped.
  const none = clone();
  none.hero.imageAlt = "Old words";
  assert.equal(parseHomepageContent(none).hero.imageAlt, "");
  // Content saved before the photo existed still loads, with no photo.
  const merged = mergeStoredContent({ hero: { heading: "Hello" } });
  assert.deepEqual([merged.hero.imageId, merged.hero.imageAlt], ["", ""]);
  assert.equal(merged.hero.mobileImageId, "");
});

test("the phone hero photo is optional, checked, and needs a description", () => {
  const bad = clone();
  bad.hero.mobileImageId = "not-a-uuid";
  bad.hero.imageAlt = "Candles";
  assert.throws(() => parseHomepageContent(bad), ContentValidationError);
  const noWords = clone();
  noWords.hero.mobileImageId = uuid;
  noWords.hero.imageAlt = " ";
  assert.throws(() => parseHomepageContent(noWords), ContentValidationError);
  const ok = clone();
  ok.hero.mobileImageId = uuid;
  ok.hero.imageAlt = "Candles on a shelf";
  const parsed = parseHomepageContent(ok).hero;
  assert.deepEqual([parsed.mobileImageId, parsed.imageAlt], [uuid, "Candles on a shelf"]);
});

test("top bar messages and selling points are validated", () => {
  const cases = [
    (c) => { c.announcement.messages = []; },
    (c) => { c.announcement.messages = Array.from({ length: 9 }, () => ({ text: "Hi", href: "" })); },
    (c) => { c.announcement.messages[0].text = " "; },
    (c) => { c.announcement.messages[0].text = "x".repeat(81); },
    (c) => { c.announcement.messages[0].href = "javascript:alert(1)"; },
    (c) => { c.usp.items.pop(); },
    (c) => { c.usp.items[0].icon = "toString"; },
    (c) => { c.usp.items[0].heading = ""; },
  ];
  for (const mutate of cases) {
    const content = clone();
    mutate(content);
    assert.throws(() => parseHomepageContent(content), ContentValidationError);
  }
  // Content published before these existed keeps its own text and gains the defaults.
  const { announcement, usp, ...older } = clone();
  older.hero.heading = "Mine";
  const merged = mergeStoredContent(older);
  assert.equal(merged.hero.heading, "Mine");
  assert.deepEqual([merged.announcement, merged.usp], [announcement, usp]);
});

test("the top bar follows the delivery charge and hides links to empty categories", () => {
  const { messages } = DEFAULT_HOMEPAGE_CONTENT.announcement;
  const show = (deliveryFee, categorySlugs) =>
    shownAnnouncements(messages, { deliveryFee, categorySlugs, whatsAppUrl: "https://wa.me/1" });
  const usual = show("79.00", []);
  assert.equal(usual.length, 4);
  assert.equal(usual[2].text, "Flat ₹79 delivery anywhere in India");
  assert.deepEqual(usual[3], { text: "Gifting or bulk orders? WhatsApp us", href: "https://wa.me/1", external: true });
  assert.equal(show("0.00", [])[2].text, "Free delivery anywhere in India");
  assert.equal(show("79.00", ["wax-sachets"])[4].href, "/category/wax-sachets");
});

test("stored content falls back to defaults when partial or invalid", () => {
  assert.deepEqual(mergeStoredContent(undefined), DEFAULT_HOMEPAGE_CONTENT);
  assert.deepEqual(mergeStoredContent({ hero: { heading: "" } }), DEFAULT_HOMEPAGE_CONTENT);
  const merged = mergeStoredContent({ hero: { heading: "Hello" } });
  assert.equal(merged.hero.heading, "Hello");
  assert.equal(merged.hero.ctaText, "Shop Collection");
  // Content saved while Gifting and Our Story were on the home page keeps its own text and order.
  const older = mergeStoredContent({ hero: { heading: "Hello", secondaryCtaText: "Explore Gifting" }, gifting: { visible: true }, story: { visible: true },
    sectionOrder: ["story", "gifting", "collections", "bestsellers", "instagram"] });
  assert.equal(older.hero.heading, "Hello");
  assert.deepEqual(older.sectionOrder, ["collections", "bestsellers", "instagram"]);
});

test("settings validation covers store and storefront sections", () => {
  const store = parseSettingsSection("store", {
    name: " Beaula ",
    email: "hi@example.com",
    phone: "+91 98765 43210",
    address: "",
  });
  assert.equal(store.values.name, "Beaula");

  const bad = [
    ["store", { name: "", email: "", phone: "", address: "" }],
    ["store", { name: "A", email: "nope", phone: "", address: "" }],
    ["store", { name: "A", email: "", phone: "abc", address: "" }],
    ["storefront", { ...DEFAULT_SETTINGS.storefront, timezone: "Mars/Base" }],
    ["storefront", { ...DEFAULT_SETTINGS.storefront, instagramUrl: "http://insecure.example" }],
    ["operations", {}],
    ["store", null],
  ];
  for (const [section, values] of bad) {
    assert.throws(() => parseSettingsSection(section, values), SettingsValidationError);
  }
  const hidden = parseSettingsSection("storefront", {
    ...DEFAULT_SETTINGS.storefront,
    announcementVisible: false,
    instagramUrl: "https://instagram.com/beaulakrafts",
  });
  assert.equal(hidden.values.announcementVisible, false);
  assert.deepEqual(mergeStoredSettings({}), DEFAULT_SETTINGS);
  assert.equal(
    mergeStoredSettings({ store: { name: "Custom" } }).store.name,
    "Custom",
  );
});

test("customer filters, sorting and email handling are sanitised", () => {
  assert.deepEqual(parseCustomerFilters({}), {
    query: "",
    sort: "last_order",
    direction: "desc",
    page: 1,
  });
  assert.deepEqual(
    parseCustomerFilters({ q: " Ann ", sort: "name", page: "2" }),
    { query: "Ann", sort: "name", direction: "asc", page: 2 },
  );
  assert.equal(parseCustomerFilters({ sort: "drop table" }).sort, "last_order");
  assert.equal(parseCustomerFilters({ dir: "sideways" }).direction, "desc");
  assert.equal(normaliseCustomerEmail(" Ann@Example.COM "), "ann@example.com");
  assert.equal(normaliseCustomerEmail("not an email"), null);
  assert.equal(escapeLike("a%b_c"), "a\\%b\\_c");
  assert.equal(CUSTOMERS_PAGE_SIZE, 25);
});

test("settings migration adds the table and owner permissions, then rolls back", async () => {
  await db.query(
    "INSERT INTO admin_roles (role_key, name) VALUES ('owner', 'Owner')",
  );
  await applyMigration(settingsMigration);

  const granted = await db.query(
    `SELECT p.permission_key FROM admin_role_permissions rp
     JOIN admin_roles r ON r.id = rp.role_id
     JOIN admin_permissions p ON p.id = rp.permission_id
     WHERE r.role_key = 'owner' ORDER BY 1`,
  );
  assert.deepEqual(granted.rows.map((r) => r.permission_key), [
    "settings.manage",
    "settings.view",
  ]);
  await assert.rejects(
    db.query("INSERT INTO store_settings (setting_key, value) VALUES ('secrets', '{}')"),
  );

  await applyMigration(settingsMigration, "down");
  const gone = await db.query(
    "SELECT count(*)::int AS n FROM admin_permissions WHERE permission_key LIKE 'settings.%'",
  );
  assert.equal(gone.rows[0].n, 0);
  await applyMigration(settingsMigration);
});

test("settings migration rollback preserves pre-existing permissions and links", async () => {
  await applyMigration(settingsMigration, "down");
  await db.query("INSERT INTO admin_roles (role_key, name) VALUES ('viewer', 'Viewer')");
  await db.query(
    "INSERT INTO admin_permissions (permission_key, description) VALUES ('settings.view', 'pre-existing')",
  );
  await db.query(
    `INSERT INTO admin_role_permissions (role_id, permission_id)
     SELECT r.id, p.id FROM admin_roles r, admin_permissions p
     WHERE r.role_key IN ('viewer', 'owner') AND p.permission_key = 'settings.view'`,
  );

  await applyMigration(settingsMigration);
  const view = await db.query(
    "SELECT description FROM admin_permissions WHERE permission_key = 'settings.view'",
  );
  assert.equal(view.rows[0].description, "pre-existing");
  await applyMigration(settingsMigration, "down");

  const kept = await db.query(
    `SELECT r.role_key FROM admin_role_permissions rp
     JOIN admin_roles r ON r.id = rp.role_id
     JOIN admin_permissions p ON p.id = rp.permission_id
     WHERE p.permission_key = 'settings.view' ORDER BY 1`,
  );
  assert.deepEqual(kept.rows.map((r) => r.role_key), ["owner", "viewer"]);
  const manage = await db.query(
    "SELECT count(*)::int AS n FROM admin_permissions WHERE permission_key = 'settings.manage'",
  );
  assert.equal(manage.rows[0].n, 0);
  const tracking = await db.query(
    "SELECT to_regclass('store_settings_migration_created') AS t",
  );
  assert.equal(tracking.rows[0].t, null);

  await db.query("DELETE FROM admin_role_permissions");
  await db.query("DELETE FROM admin_permissions WHERE permission_key LIKE 'settings.%'");
  await db.query("DELETE FROM admin_roles WHERE role_key = 'viewer'");
  await applyMigration(settingsMigration);
});

test("grant migration limits write access to content and settings", async () => {
  const table = async (name, kind) =>
    (await db.query(`SELECT has_table_privilege('beaulakrafts_app', $1, $2) AS ok`, [name, kind])).rows[0].ok;
  const column = async (tableName, col) =>
    (await db.query(`SELECT has_column_privilege('beaulakrafts_app', $1, $2, 'UPDATE') AS ok`, [tableName, col])).rows[0].ok;

  await applyMigration(grantMigration);
  assert.equal(await table("public.website_content", "INSERT"), true);
  assert.equal(await table("public.website_content", "DELETE"), false);
  assert.equal(await table("public.website_content", "UPDATE"), false);
  assert.equal(await column("public.website_content", "content"), true);
  assert.equal(await column("public.website_content", "content_key"), false);
  assert.equal(await table("public.store_settings", "SELECT"), true);
  assert.equal(await table("public.store_settings", "INSERT"), true);
  assert.equal(await table("public.store_settings", "DELETE"), false);
  assert.equal(await column("public.store_settings", "value"), true);
  assert.equal(await column("public.store_settings", "setting_key"), false);

  await applyMigration(grantMigration, "down");
  assert.equal(await table("public.store_settings", "SELECT"), false);
  assert.equal(await table("public.website_content", "INSERT"), false);
});

test("a draft row never changes the published homepage row", async () => {
  const draft = JSON.stringify(clone());
  await db.query(
    `INSERT INTO website_content (content_key, content_type, content, publication_status)
     VALUES ('homepage.draft', 'homepage', $1::jsonb, 'draft')`,
    [draft],
  );
  const live = await db.query(
    "SELECT 1 FROM website_content WHERE content_key = 'homepage' AND publication_status = 'published'",
  );
  assert.equal(live.rowCount, 0);
  await assert.rejects(
    db.query(
      `INSERT INTO website_content (content_key, content_type, content, publication_status)
       VALUES ('x', 'homepage', '[]'::jsonb, 'draft')`,
    ),
  );
});
