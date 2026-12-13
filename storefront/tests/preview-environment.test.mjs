import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(new URL("../scripts/dev-preview.mjs", import.meta.url));
const url = "postgresql://beaulakrafts_app:synthetic@preview.example.neon.tech/neondb?sslmode=require";
const secret = "s".repeat(32);

function verify(t, preview, inherited = {}, local = "DATABASE_APP_URL=$PREVIEW_DATABASE_APP_URL\n") {
  const directory = mkdtempSync(join(tmpdir(), "beaulakrafts-preview-env-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, ".env.preview.local"), preview);
  writeFileSync(join(directory, ".env.local"), local);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:NODE_ENV|DATABASE_APP_URL|PREVIEW_DATABASE_APP_URL|CHECKOUT_.*|RAZORPAY_WEBHOOK_ENABLED|PAYMENT_RECONCILIATION_ENABLED|__NEXT_PROCESSED_ENV)$/i.test(key)));
  return spawnSync(process.execPath, ["--env-file=.env.preview.local", script, "--verify"], {
    cwd: directory, env: { ...env, ...inherited }, encoding: "utf8",
  });
}

test("preview startup loads the saved secret and target through the Next development loader", (t) => {
  const result = verify(t, `PREVIEW_DATABASE_APP_URL=${url}\nCHECKOUT_RATE_LIMIT_SECRET=${secret}\n`);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic|ssssssss/);
});

test("preview startup rejects missing or overridden configuration, unsafe targets and enabled gates", (t) => {
  const valid = `PREVIEW_DATABASE_APP_URL=${url}\nCHECKOUT_RATE_LIMIT_SECRET=${secret}\n`;
  for (const [file, inherited, local] of [
    [`PREVIEW_DATABASE_APP_URL=${url}\n`, {}, undefined],
    [`PREVIEW_DATABASE_APP_URL=${url}\nCHECKOUT_RATE_LIMIT_SECRET=short\n`, {}, undefined],
    [valid, { CHECKOUT_RATE_LIMIT_SECRET: "x".repeat(32) }, undefined],
    [valid, { DATABASE_APP_URL: url.replace("preview.example", "other") }, undefined],
    [valid, {}, "DATABASE_APP_URL=postgresql://neondb_owner:synthetic@preview.example.neon.tech/neondb\n"],
    [valid, { CHECKOUT_PAYMENT_ENABLED: "true" }, undefined],
  ]) {
    const result = verify(t, file, inherited, local);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic|ssssssss/);
  }
});
