import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import {
  EnquiryValidationError,
  allowedEnquiryTransitions,
  parseEnquiryFilters,
  parseEnquiryStatusUpdate,
  permissionForEnquiryStatus,
} from "../src/lib/enquiry-validation.ts";

const require = createRequire(import.meta.url);
const db = new PGlite({ extensions: { btree_gist } });
const migrations = [
  "20261205225000_enable_btree_gist",
  "20261205225100_admin_catalog_foundation",
  "20261205225200_products_images_main_image",
  "20261205225300_pricing_fragrances_customisation",
  "20261205225900_bulk_enquiries",
];
const grant = "20261212030000_grant_app_enquiry_management";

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

test("transitions move forward only and closing needs its own permission", () => {
  assert.deepEqual(allowedEnquiryTransitions("new"), [
    "in_review",
    "contacted",
    "closed",
  ]);
  assert.deepEqual(allowedEnquiryTransitions("contacted"), ["closed"]);
  assert.deepEqual(allowedEnquiryTransitions("closed"), []);
  assert.equal(permissionForEnquiryStatus("closed"), "enquiries.close");
  assert.equal(permissionForEnquiryStatus("contacted"), "enquiries.respond");
});

test("parseEnquiryStatusUpdate rejects invalid requests", () => {
  assert.deepEqual(
    parseEnquiryStatusUpdate({ status: "contacted", expectedStatus: "new" }),
    { status: "contacted", expectedStatus: "new" },
  );
  for (const body of [
    null,
    { status: "quoted", expectedStatus: "new" },
    { status: "new", expectedStatus: "contacted" },
    { status: "contacted", expectedStatus: "closed" },
    { status: "contacted" },
  ]) {
    assert.throws(() => parseEnquiryStatusUpdate(body), EnquiryValidationError);
  }
});

test("parseEnquiryFilters sanitises input", () => {
  assert.deepEqual(
    parseEnquiryFilters({ q: " Acme ", from: "2026-13-01", to: "2026-12-31", status: "bogus", page: "-2" }),
    { query: "Acme", from: null, to: "2026-12-31", status: null, page: 1 },
  );
  assert.equal(parseEnquiryFilters({ status: "closed" }).status, "closed");
});

test("grant migration allows read and status-only update, then rolls back", async () => {
  const table = async (name, kind) =>
    (await db.query(`SELECT has_table_privilege('beaulakrafts_app', $1, $2) AS ok`, [name, kind])).rows[0].ok;
  const column = async (col) =>
    (await db.query(
      `SELECT has_column_privilege('beaulakrafts_app', 'public.bulk_enquiries', $1, 'UPDATE') AS ok`,
      [col],
    )).rows[0].ok;

  await applyMigration(grant);
  assert.equal(await table("public.bulk_enquiries", "SELECT"), true);
  assert.equal(await table("public.bulk_enquiry_items", "SELECT"), true);
  assert.equal(await table("public.bulk_enquiries", "INSERT"), false);
  assert.equal(await table("public.bulk_enquiries", "DELETE"), false);
  assert.equal(await table("public.bulk_enquiries", "UPDATE"), false);
  assert.equal(await table("public.bulk_enquiry_items", "UPDATE"), false);
  assert.equal(await column("status"), true);
  assert.equal(await column("closed_at"), true);
  assert.equal(await column("email"), false);
  assert.equal(await column("message"), false);

  await applyMigration(grant, "down");
  assert.equal(await table("public.bulk_enquiries", "SELECT"), false);
  assert.equal(await column("status"), false);
});

test("schema only accepts the existing enquiry statuses", async () => {
  await db.query(
    "INSERT INTO bulk_enquiries (contact_name, email, status) VALUES ('T', 't@example.com', 'contacted')",
  );
  await assert.rejects(
    db.query("INSERT INTO bulk_enquiries (contact_name, email, status) VALUES ('T', 't@example.com', 'quoted')"),
  );
});
