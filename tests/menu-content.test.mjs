import assert from "node:assert/strict";
import { test } from "node:test";
import { ContentValidationError } from "../src/lib/content-validation.ts";
import { automaticMenu, parseMenuContent, readMenuContent, resolveMenu } from "../src/lib/menu-content.ts";

const jars = { id: "8f0c8a52-5d8e-4f1b-9a51-3a0c2f1b7e10", name: "Jar Candles", slug: "jar-candles" };
const wax = { id: "1b6b6d0e-2f5a-4c3e-8d6f-6a2b9e1c4d20", name: "Wax Sachets", slug: "wax-sachets" };
const item = (kind, target, extra = {}) => ({ kind, target, label: "", hidden: false, children: [], ...extra });

test("before anything is saved, the menu is Shop and the first four categories", () => {
  const five = [jars, wax, { ...jars, id: "a", slug: "a" }, { ...jars, id: "b", slug: "b" }, { ...jars, id: "c", slug: "c" }];
  const menu = resolveMenu(null, five);
  assert.deepEqual(menu.map((link) => link.href), ["/shop", "/category/jar-candles", "/category/wax-sachets", "/category/a", "/category/b"]);
  assert.equal(automaticMenu(five).items.length, 5);
});

test("hidden items and categories with nothing for sale are left out", () => {
  const content = parseMenuContent({ items: [
    item("page", "home"),
    item("category", jars.id, { hidden: true }),
    item("category", wax.id),
    item("link", "https://instagram.com/beaulakrafts", { label: "Instagram" }),
  ] });
  const menu = resolveMenu(content, [jars]);
  assert.deepEqual(menu.map((link) => [link.label, link.href, link.external]), [
    ["Home", "/", false],
    ["Instagram", "https://instagram.com/beaulakrafts", true],
  ]);
});

test("one level of sub-items, with their own names", () => {
  const content = parseMenuContent({ items: [
    item("page", "shop", { label: "Candles", children: [item("category", jars.id), item("category", wax.id, { hidden: true })] }),
  ] });
  const [shop] = resolveMenu(content, [jars, wax]);
  assert.equal(shop.label, "Candles");
  assert.deepEqual(shop.children.map((link) => link.label), ["Jar Candles"]);
  assert.throws(() => parseMenuContent({ items: [
    item("page", "shop", { children: [item("page", "home", { children: [item("page", "account")] })] }),
  ] }), /cannot have their own sub-items/);
});

test("unsafe or incomplete items are refused", () => {
  const refuse = (items, pattern) => assert.throws(() => parseMenuContent({ items }), (error) =>
    error instanceof ContentValidationError && pattern.test(error.message));
  refuse([], /at least one/);
  refuse([item("link", "javascript:alert(1)", { label: "Bad" })], /must start with/);
  refuse([item("link", "//evil.example", { label: "Bad" })], /must start with/);
  refuse([item("link", "/shop")], /name is required/);
  refuse([item("page", "admin")], /shop page/);
  refuse([item("category", "not-an-id")], /choose a category/);
  refuse([item("page", "shop", { label: "<b>" })], /cannot contain/);
  refuse(Array.from({ length: 7 }, () => item("page", "shop")), /at most 6/);
  refuse(Array.from({ length: 11 }, () => item("page", "shop", { hidden: true })), /at most 10/);
});

test("a broken saved menu falls back to the automatic one", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal(await readMenuContent({ query: async () => ({ rows: [] }) }), null);
    assert.equal(await readMenuContent({ query: async () => ({ rows: [{ content: { items: "x" } }] }) }), null);
    assert.equal(await readMenuContent({ query: async () => { throw new Error("down"); } }), null);
  } finally {
    console.error = quiet;
  }
  const saved = { items: [item("page", "shop")] };
  assert.deepEqual(await readMenuContent({ query: async () => ({ rows: [{ content: saved }] }) }), saved);
});
