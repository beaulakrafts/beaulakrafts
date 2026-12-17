// Runs every check and prints a short report. Use: npm run test:all
// The page review uses the practice shop from .env.preview.local, never the live one.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const node = process.execPath;
const bin = (path) => resolve("node_modules", path);
const PORT = 3199;

function postgresBin() {
  const root = resolve("node_modules/@embedded-postgres");
  const found = existsSync(root) && readdirSync(root).map((name) => join(root, name, "native/bin")).find(existsSync);
  if (!found) throw new Error("The test database is not installed. Run npm install first.");
  return found;
}

function run(args, env = {}) {
  const result = spawnSync(node, args, {
    encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024,
  });
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}

async function answers(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

// Reuses a preview that is already open, because Next.js allows one per project.
async function reviewPages() {
  if (await answers("http://localhost:3127/")) return run(["scripts/site-check.mjs", "http://localhost:3127"]);
  const server = spawn(node, ["--env-file=.env.preview.local", "scripts/dev-preview.mjs", "--port", String(PORT)], {
    stdio: "ignore",
  });
  try {
    const url = `http://localhost:${PORT}`;
    for (let tries = 0; !(await answers(url)); tries++) {
      if (tries > 60) return { ok: false, output: "The practice shop did not start." };
      await new Promise((done) => setTimeout(done, 1000));
    }
    return run(["scripts/site-check.mjs", url]);
  } finally {
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"]);
    else server.kill();
  }
}

const tests = readdirSync("tests").filter((name) => name.endsWith(".test.mjs")).map((name) => `tests/${name}`);
const steps = [
  ["Code types", () => run([bin("typescript/bin/tsc"), "--noEmit", "-p", "."])],
  ["Code style", () => run([bin("eslint/bin/eslint.js"), "src", "tests", "scripts"])],
  ["Prices, cart, stock, orders and payments", () => run(["--test", ...tests], { TEST_POSTGRES_BIN: postgresBin() })],
  ["Site builds", () => run([bin("next/dist/bin/next"), "build"])],
  ["Every page at 375, 768 and 1280px", reviewPages],
];

const report = [];
for (const [name, check] of steps) {
  process.stdout.write(`… ${name}\n`);
  const started = Date.now();
  let result;
  try {
    result = await check();
  } catch (error) {
    result = { ok: false, output: error.message };
  }
  const counts = result.output.match(/^ℹ pass (\d+)[\s\S]*?^ℹ fail (\d+)/m);
  report.push({ name, ...result, note: counts ? ` (${counts[1]} passed, ${counts[2]} failed)` : "", seconds: Math.round((Date.now() - started) / 1000) });
}

console.log("\n===== Report =====");
for (const { name, ok, note, seconds } of report) console.log(`${ok ? "✔" : "✖"} ${name}${note} – ${seconds}s`);
for (const { name, ok, output } of report) {
  if (ok) continue;
  const lines = output.split("\n");
  const failed = lines.findIndex((line) => line.startsWith("✖ failing tests"));
  console.log(`\n--- ${name} ---\n${(failed >= 0 ? lines.slice(failed) : lines).slice(-80).join("\n")}`);
}
process.exitCode = report.every(({ ok }) => ok) ? 0 : 1;
