import assert from "node:assert/strict";
import test from "node:test";
import { strictDatabaseUrl } from "../src/lib/database-url.ts";

test("asks for the strict certificate check by name", () => {
  for (const mode of ["prefer", "require", "verify-ca"]) {
    const url = new URL(strictDatabaseUrl(`postgresql://app:p%40ss@db.example.com/shop?sslmode=${mode}&channel_binding=require`));
    assert.equal(url.searchParams.get("sslmode"), "verify-full");
    assert.equal(url.searchParams.get("channel_binding"), "require");
    assert.equal(url.password, "p%40ss");
    assert.equal(url.hostname, "db.example.com");
  }
});

test("leaves other connection strings alone", () => {
  for (const value of [
    "postgresql://app:secret@db.example.com/shop?sslmode=verify-full",
    "postgresql://app:secret@localhost:5432/shop",
    "postgresql://app:secret@localhost/shop?sslmode=disable",
  ]) {
    assert.equal(strictDatabaseUrl(value), value);
  }
});
