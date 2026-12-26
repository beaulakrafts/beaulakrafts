import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as money from "../src/lib/admin-money.ts";
import * as validation from "../src/lib/order-validation.ts";

async function renderPage(path, data, props) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const pageHeader = ({ title, description, children }) =>
    jsx("header", { children: [title, description, children] });
  const passThrough = ({ title, description, children }) =>
    jsx("div", { children: [title, description, children] });
  const dataTable = ({ rows, columns, empty }) => rows.length === 0
    ? empty ?? null
    : jsx("table", { children: rows.map((row) => columns.map((column) => column.cell(row))) });
  const mocks = {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "next/link": { __esModule: true, default: "a" },
    "next/navigation": { notFound: () => { throw new Error("not found"); } },
    "@/lib/admin-auth": { AdminAuthorizationError: class extends Error {} },
    "@/lib/admin-money": money,
    "@/lib/order-validation": validation,
    "@/lib/order-catalog": { getOrderList: async () => data, getOrderDetail: async () => data },
    "@/lib/customer-catalog": { getCustomerDetail: async () => data },
    "../_components/admin-shell": { AdminShell: "div" },
    "../../_components/admin-shell": { AdminShell: "div" },
    ...Object.fromEntries(["../", "../../"].flatMap((up) => [
      [`${up}_components/ui/page-header`, { PageHeader: pageHeader }],
      [`${up}_components/ui/card`, { Card: passThrough }],
      [`${up}_components/ui/data-table`, { DataTable: dataTable }],
      [`${up}_components/ui/empty-state`, { EmptyState: passThrough }],
      [`${up}_components/ui/status-badge`, { StatusBadge: passThrough }],
      [`${up}_components/ui/tabs`, { Tabs: () => null }],
    ])),
    "./order-tones": { orderStatusTone: () => "neutral", paymentStatusTone: () => "neutral" },
    "../order-tones": { orderStatusTone: () => "neutral", paymentStatusTone: () => "neutral" },
    "../../orders/order-tones": { orderStatusTone: () => "neutral", paymentStatusTone: () => "neutral" },
    "./next-step": { nextStep: () => null },
    "./fulfilment-panel": { FulfilmentPanel: () => null },
    "./order-status-form": { OrderStatusForm: () => null },
  };
  const exports = {};
  vm.runInNewContext(code, {
    exports, URLSearchParams, decodeURIComponent, Intl, Date,
    require: (name) => {
      if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`);
      return mocks[name];
    },
  });
  const tree = await exports.default(props);
  function text(node) {
    if (node == null || typeof node === "boolean") return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(text).join(" ");
    if (typeof node.type === "function") return text(node.type(node.props));
    return text(node.props?.children);
  }
  return text(tree);
}

test("order list displays a pending total", async () => {
  const text = await renderPage("../src/app/admin/orders/page.tsx", {
    total: 1,
    orders: [{ id: "1", orderNumber: "O1", customerName: "Buyer", customerEmail: "buyer@example.test", placedAt: "2026-01-01", itemCount: 1, totalAmount: null, paymentStatus: "awaiting_shipping", fulfilmentStatus: "pending_shipping" }],
  }, { searchParams: Promise.resolve({}) });
  assert.match(text, /Pending/);
  assert.doesNotMatch(text, /₹\s*0/);
});

test("order detail displays pending shipping, total and payment amounts", async () => {
  const text = await renderPage("../src/app/admin/orders/[id]/page.tsx", {
    id: "1", orderNumber: "O1", status: "pending_shipping", paymentStatus: "awaiting_shipping",
    customerName: "Buyer", customerEmail: "buyer@example.test", customerPhone: "123",
    placedAt: "2026-01-01", addresses: [], items: [], itemsSubtotal: "100.00",
    shippingAmount: null, totalAmount: null,
    payments: [{ id: "p", status: "awaiting_shipping", amount: null, createdAt: "2026-01-01", failureDescription: null }],
    shipments: [], history: [],
  }, { params: Promise.resolve({ id: "1" }) });
  assert.equal((text.match(/Pending/g) ?? []).length >= 4, true);
  assert.doesNotMatch(text, /₹\s*0/);
});

test("customer detail displays a pending order total", async () => {
  const text = await renderPage("../src/app/admin/customers/[email]/page.tsx", {
    name: "Buyer", email: "buyer@example.test", phone: "123", totalOrders: 1,
    totalSpend: "100.00", addresses: [],
    orders: [{ id: "1", orderNumber: "O1", placedAt: "2026-01-01", status: "pending_shipping", total: null }],
  }, { params: Promise.resolve({ email: "buyer@example.test" }) });
  assert.match(text, /Pending/);
  assert.doesNotMatch(text, /₹\s*0/);
});
