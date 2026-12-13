import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";
import nextEnv from "@next/env";

const preview = parseEnv(readFileSync(".env.preview.local", "utf8"));
if (process.env.NODE_ENV && process.env.NODE_ENV !== "development") {
  throw new Error("Preview development requires NODE_ENV=development.");
}
nextEnv.loadEnvConfig(process.cwd(), true);

const secret = preview.CHECKOUT_RATE_LIMIT_SECRET;
if (!secret || Buffer.byteLength(secret, "utf8") < 32 ||
    process.env.CHECKOUT_RATE_LIMIT_SECRET !== secret) {
  throw new Error("The preview checkout rate-limit secret is missing, invalid, or overridden.");
}

let saved;
let effective;
try {
  saved = new URL(preview.PREVIEW_DATABASE_APP_URL);
  effective = new URL(process.env.DATABASE_APP_URL);
} catch {
  throw new Error("The preview application database URL is missing or invalid.");
}
if (!["postgres:", "postgresql:"].includes(saved.protocol) ||
    !saved.hostname.endsWith(".neon.tech") || !saved.password ||
    decodeURIComponent(saved.username) !== "beaulakrafts_app" || saved.pathname !== "/neondb" ||
    effective.href !== saved.href) {
  throw new Error("The effective application database does not match the saved preview target.");
}
for (const name of [
  "CHECKOUT_ORDER_CREATION_ENABLED", "CHECKOUT_PAYMENT_ENABLED", "RAZORPAY_WEBHOOK_ENABLED",
  "CHECKOUT_EXPIRY_ENABLED", "PAYMENT_RECONCILIATION_ENABLED",
]) {
  if (process.env[name] === "true") throw new Error(`${name} must remain disabled for preview development.`);
}

if (process.argv.slice(2).includes("--verify")) {
  console.log("Preview development environment verified; checkout and workers remain disabled.");
} else {
  const env = { ...process.env };
  delete env.__NEXT_PROCESSED_ENV;
  const require = createRequire(import.meta.url);
  const child = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", ...process.argv.slice(2)], {
    env, stdio: "inherit",
  });
  child.on("error", (error) => {
    console.error("Could not start preview development server.", error.message);
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}
