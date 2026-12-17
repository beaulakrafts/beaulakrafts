// Opens every public page at phone, tablet and computer width and lists layout,
// contrast, label and image problems. Looks only: it never places an order.
// Usage: node scripts/site-check.mjs http://localhost:3127 [folder for screenshots]
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright-core";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const shots = process.argv[3];
if (shots) mkdirSync(shots, { recursive: true });

const WIDTHS = [375, 768, 1280];
const MAX_IMAGE_BYTES = 300 * 1024;
const chrome = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find((path) => path && existsSync(path));
if (!chrome) throw new Error("Google Chrome was not found. Set CHROME_PATH to its location.");

function inspect() {
  const problems = [];
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (color) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data];
  };
  const luminance = ([r, g, b]) => {
    const part = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
  };
  // A ribbon paints its colour on ::before, so look there as well.
  const background = (element) => {
    for (let node = element; node; node = node.parentElement) {
      for (const pseudo of [null, "::before"]) {
        const style = getComputedStyle(node, pseudo);
        if (pseudo && (style.content === "none" || style.position !== "absolute" || style.inset !== "0px")) continue;
        const colour = rgba(style.backgroundColor);
        if (colour[3] > 250) return colour;
      }
    }
    return [255, 255, 255, 255];
  };
  const shown = (element) =>
    element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    !element.closest(".sr-only, nextjs-portal");
  const name = (element) =>
    `"${(element.getAttribute("aria-label") || element.textContent || element.className || element.tagName).trim().replace(/\s+/g, " ").slice(0, 40)}"`;

  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 0) problems.push(`page scrolls sideways by ${wide}px`);

  const headings = document.querySelectorAll("h1").length;
  if (headings !== 1) problems.push(`${headings} main headings (h1), expected 1`);
  if (!document.title) problems.push("no page title");
  if (!document.querySelector('meta[name="description"]')?.content) problems.push("no page description");

  const texts = [];
  for (const element of document.body.querySelectorAll("*")) {
    if (!shown(element)) continue;
    const own = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    if (!own) continue;
    texts.push(element);
    const style = getComputedStyle(element);
    const size = parseFloat(style.fontSize);
    const [a, b] = [luminance(rgba(style.color)), luminance(background(element))];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const large = size >= 24 || (size >= 18.6 && Number(style.fontWeight) >= 700);
    // Switched-off controls are exempt from the contrast rule.
    const off = element.closest(":disabled, [aria-disabled='true']");
    if (!off && ratio < (large ? 3 : 4.5)) problems.push(`low contrast ${ratio.toFixed(2)}: ${name(element)}`);
    if (size < 11) problems.push(`tiny text ${size}px: ${name(element)}`);
    if (style.overflowX === "hidden" && element.scrollWidth > element.clientWidth + 1 && style.textOverflow !== "ellipsis") {
      problems.push(`text cut off: ${name(element)}`);
    }
  }

  for (const image of document.images) {
    if (!image.hasAttribute("alt")) problems.push(`image without alt text: ${image.src.slice(-50)}`);
    if (shown(image) && image.complete && !image.naturalWidth) problems.push(`broken image: ${image.src.slice(-50)}`);
    if (image.getBoundingClientRect().top + scrollY > innerHeight * 1.5 && image.loading !== "lazy") {
      problems.push(`image below the fold is not lazy: ${image.src.slice(-50)}`);
    }
  }
  for (const control of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea")) {
    if (!shown(control)) continue;
    const labelled = control.getAttribute("aria-label") || control.getAttribute("aria-labelledby") ||
      control.textContent.trim() || control.labels?.length || control.querySelector("img[alt]:not([alt=''])");
    if (!labelled) problems.push(`control without a label: ${control.outerHTML.slice(0, 80)}`);
  }
  for (const section of document.querySelectorAll("main section, main .product-grid, main .catalogue-grid")) {
    if (shown(section) && !section.textContent.trim() && !section.querySelector("img, svg")) {
      problems.push(`empty section: ${section.className}`);
    }
  }

  // Two pieces of text, or two controls, drawn on top of each other.
  const fixed = (element) => {
    for (let node = element; node; node = node.parentElement) {
      if (["fixed", "sticky"].includes(getComputedStyle(node).position)) return true;
    }
    return false;
  };
  const boxes = texts.filter((element) => !fixed(element)).map((element) => {
    // Only its own words: text inside it is measured on its own, and screen-reader text is skipped.
    // One box per line, because a link that wraps is not one solid rectangle.
    return [...element.childNodes].filter((node) => node.nodeType === 3 && node.textContent.trim()).flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].map((box) => ({ element, box }));
    });
  }).flat().filter(({ box }) => box.width && box.height);
  boxes.forEach(({ element, box }, index) => {
    for (const other of boxes.slice(index + 1)) {
      if (element.contains(other.element) || other.element.contains(element)) continue;
      const x = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
      const y = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
      if (x > 3 && y > 6) problems.push(`overlap: ${name(element)} and ${name(other.element)}`);
    }
  });

  const look = (element) => {
    const style = getComputedStyle(element);
    return [style.fontFamily.split(",")[0], style.fontSize, style.fontWeight, style.letterSpacing, style.textTransform,
      `radius ${style.borderRadius}`, `height ${Math.round(element.getBoundingClientRect().height)}`,
      `bg ${style.backgroundColor}`].join(" · ");
  };
  return {
    problems: [...new Set(problems)],
    fonts: [...new Set(texts.map((element) => getComputedStyle(element).fontFamily.split(",")[0]))],
    buttons: [...document.querySelectorAll("main button, main .button")].filter(shown).map((element) => [look(element), name(element)]),
    headings: [...document.querySelectorAll("main h1, main h2")].filter(shown).map((element) => {
      const style = getComputedStyle(element);
      return [`${element.tagName} ${style.fontFamily.split(",")[0]} ${style.fontSize} ${style.fontWeight} ${style.color}`, name(element)];
    }),
  };
}

// The floating button must not cover text once the visitor reaches the end.
function inspectEnd() {
  const float = document.querySelector(".whatsapp-float")?.getBoundingClientRect();
  if (!float) return [];
  return [...document.querySelectorAll(".site-footer *")].filter((element) =>
    [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())).filter((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const box = range.getBoundingClientRect();
    return Math.min(box.right, float.right) - Math.max(box.left, float.left) > 2 &&
      Math.min(box.bottom, float.bottom) - Math.max(box.top, float.top) > 2;
  }).map((element) => `WhatsApp button covers "${element.textContent.trim().slice(0, 40)}" at the end of the page`);
}

const browser = await chromium.launch({ executablePath: chrome });
const findings = new Map();
const styles = { buttons: new Map(), headings: new Map(), fonts: new Map() };
const note = (map, key, where) => map.set(key, (map.get(key) ?? new Set()).add(where));

const scout = await browser.newPage();
const links = async (path, selector) => {
  await scout.goto(base + path, { waitUntil: "networkidle" });
  return scout.$$eval(selector, (all) => [...new Set(all.map((a) => a.getAttribute("href")))]);
};
const products = await links("/shop", 'main a[href^="/product/"]');
const internal = new Set([...(await links("/", 'a[href^="/"]')), ...products]);
const broken = [];
for (const href of internal) {
  const response = await scout.request.get(base + href);
  if (!response.ok()) broken.push(`${href} answers ${response.status()}`);
}
await scout.close();

const closeNotice = (page) => page.getByRole("button", { name: "OK", exact: true }).click({ timeout: 1500 }).catch(() => {});
const fillCart = async (page) => {
  await page.goto(`${base}/shop`, { waitUntil: "networkidle" });
  await page.locator("main .card-button").first().click();
  await page.getByText("Added to your cart").waitFor({ timeout: 10000 });
};
const pages = [
  ["home", "/"], ["shop", "/shop"], ["gifts", "/gifts/christmas"],
  ...[...internal].filter((href) => href.startsWith("/category/")).map((href) => [href.slice(1).replace("/", "-"), href]),
  ...products.slice(0, 4).map((href) => [href.slice(1).replace("/", "-"), href]),
  ["our-story", "/our-story"], ["track-order", "/track-order"],
  ...["shipping", "returns", "privacy", "terms"].map((slug) => [`policy-${slug}`, `/policies/${slug}`]),
  ["cart-empty", "/cart"], ["checkout-empty", "/checkout"],
  ["not-found", "/this-page-does-not-exist"],
  ["cart-filled", "/cart", fillCart], ["checkout", "/checkout", fillCart],
  ["menu-open", "/", null, async (page, width) => width < 1081 && page.locator(".mobile-menu summary").click({ timeout: 1500 })],
  ["search-open", "/", null, async (page) => {
    await page.getByRole("button", { name: /search/i }).first().click({ timeout: 1500 }).catch(() => {});
    await page.getByRole("searchbox").first().fill("candle", { timeout: 1500 }).catch(() => {});
    await page.waitForTimeout(900);
  }],
];

async function review(width, [label, path, before, after]) {
  const context = await browser.newContext({ viewport: { width, height: 850 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const extra = [];
  if (before) await before(page);
  page.on("pageerror", (error) => extra.push(`script error: ${error.message.slice(0, 120)}`));
  page.on("console", (message) => {
    if (message.type() === "error" && label !== "not-found") extra.push(`console error: ${message.text().slice(0, 140)}`);
  });
  page.on("response", async (response) => {
    if (response.status() >= 400 && label !== "not-found") extra.push(`${response.status()} ${response.url().slice(0, 100)}`);
    if (response.request().resourceType() === "image") {
      const size = (await response.body().catch(() => "")).length;
      if (size > MAX_IMAGE_BYTES) extra.push(`image is ${Math.round(size / 1024)} KB: ${response.url().slice(-50)}`);
    }
  });
  await page.goto(base + path, { waitUntil: "networkidle" });
  await closeNotice(page);
  if (after) await after(page, width);
  // Walk down the page so lazy images load before they are judged.
  for (let y = 0; y < (await page.evaluate(() => document.documentElement.scrollHeight)); y += 700) {
    await page.evaluate((top) => scrollTo(0, top), y);
    await page.waitForTimeout(60);
  }
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(250);
  const end = after ? [] : await page.evaluate(inspectEnd);
  await page.evaluate(() => scrollTo(0, 0));
  const result = await page.evaluate(inspect);
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
  for (const { id, impact, help, nodes } of violations) {
    if (impact === "serious" || impact === "critical") {
      extra.push(`accessibility (${impact}) ${id}: ${help}: ${nodes[0].target.join(" ").slice(0, 90)}`);
    }
  }
  for (const problem of [...result.problems, ...end, ...extra]) note(findings, problem, `${label}@${width}`);
  for (const [key, text] of result.buttons) note(styles.buttons, key, `${text} ${label}@${width}`);
  for (const [key, text] of result.headings) note(styles.headings, key, `${text} ${label}@${width}`);
  for (const font of result.fonts) note(styles.fonts, font, label);
  if (shots) {
    await page.addStyleTag({ content: "nextjs-portal{display:none}" });
    await page.screenshot({ path: join(shots, `${label}-${width}.png`), fullPage: !after });
  }
  await context.close();
}

// A few pages at a time keeps the review quick without swamping the server.
const jobs = WIDTHS.flatMap((width) => pages.map((page) => [width, page]));
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) await review(...job);
}));
await browser.close();

if (process.env.SITE_CHECK_STYLES) {
  for (const [kind, map] of Object.entries(styles)) {
    console.log(`\n== ${kind}`);
    for (const [key, where] of map) console.log(`${key}\n    ${where.size}x e.g. ${[...where].slice(0, 3).join(" | ")}`);
  }
}
console.log(`\nChecked ${pages.length} pages at ${WIDTHS.join(", ")}px, and ${internal.size} links.`);
for (const link of broken) console.log(`✖ broken link: ${link}`);
for (const [problem, where] of findings) console.log(`✖ ${problem}\n    ${[...where].slice(0, 6).join(", ")}${where.size > 6 ? ` and ${where.size - 6} more` : ""}`);
if (broken.length + findings.size === 0) console.log("✔ No problems found.");
process.exitCode = broken.length + findings.size ? 1 : 0;
