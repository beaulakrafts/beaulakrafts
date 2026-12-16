import assert from "node:assert/strict";
import test from "node:test";
import { createOrderNumber } from "../src/lib/order-number.ts";

test("order numbers are short, readable and varied", () => {
  const numbers = Array.from({ length: 500 }, createOrderNumber);
  for (const number of numbers) assert.match(number, /^BK-[2-9A-HJKMNP-TV-Z]{6}$/);
  assert.ok(new Set(numbers).size > 495);
});
