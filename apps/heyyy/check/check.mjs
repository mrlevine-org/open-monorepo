// Checks every built page of a site against WCAG 2.1 AA with axe-core in headless Chromium (#141, #131).
// Runs inside the Sandbox, next to Hugo's output: node check.mjs <built dir> <site url>
// Hugo writes absolute links to the live site, so requests to that site are answered from the built files:
// the check sees the new build, never what's live. Prints one line of JSON.
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, relative, resolve, sep } from "node:path";

// Where the Dockerfile installed Chromium, even if the Sandbox runs this without the image's environment.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= "/opt/heyyy-check/browsers";
const { chromium } = await import("playwright-core");

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const MAX_PAGES = 100;
const PAGE_TIMEOUT_MS = 15_000;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
};

const [dirArg, siteArg] = process.argv.slice(2);
if (!dirArg || !siteArg) {
  console.error("Usage: node check.mjs <built dir> <site url>");
  process.exit(2);
}
const root = resolve(dirArg);
const origin = new URL(siteArg).origin;
const axeSource = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

// Built HTML files, as the paths a visitor would open: index.html -> /, about/index.html -> /about/.
async function pages() {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .map((path) => `/${path.replace(/(^|\/)index\.html$/, "$1")}`)
    .sort();
}

// The built file for a URL path, or null if it would leave the built folder or doesn't exist.
async function builtFile(pathname) {
  const decoded = decodeURIComponent(pathname);
  const candidates = decoded.endsWith("/") ? [`${decoded}index.html`] : [decoded, `${decoded}/index.html`];
  for (const candidate of candidates) {
    const file = resolve(root, `.${candidate}`);
    if (file !== root && !file.startsWith(root + sep)) return null;
    try {
      return { body: await readFile(file), type: TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" };
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

// Hugo's redirect pages (aliases, like /page/1/ -> /) are only a meta refresh: they navigate away before axe can
// run, and have nothing to check.
const REDIRECT = /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["']?0\s*;/i;
async function isRedirect(path) {
  const file = await builtFile(path);
  return file !== null && REDIRECT.test(file.body.toString("utf8"));
}

const all = [];
for (const path of await pages()) if (!(await isRedirect(path))) all.push(path);
const checked = all.slice(0, MAX_PAGES);
const violations = [];
// Containers give Chrome a 64 MB /dev/shm, which it fills and crashes on: use /tmp instead.
const LAUNCH = { args: ["--disable-dev-shm-usage", "--disable-gpu"] };

async function openBrowser() {
  const browser = await chromium.launch(LAUNCH);
  const context = await browser.newContext();
  await context.route(`${origin}/**`, async (route) => {
    const file = await builtFile(new URL(route.request().url()).pathname);
    if (!file) return route.fulfill({ status: 404, body: "Not found" });
    return route.fulfill({ status: 200, body: file.body, contentType: file.type });
  });
  return { browser, page: await context.newPage() };
}

async function checkPage(page, path) {
  await page.goto(`${origin}${path}`, { waitUntil: "load", timeout: PAGE_TIMEOUT_MS });
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async (tags) => {
    const result = await globalThis.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
    return result.violations.map((v) => ({
      rule: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.length,
      example: v.nodes[0] ? v.nodes[0].target.join(" ") : "",
      summary: v.nodes[0] ? (v.nodes[0].failureSummary ?? "") : "",
    }));
  }, TAGS);
}

let open = await openBrowser();
try {
  for (const path of checked) {
    let found;
    try {
      found = await checkPage(open.page, path);
    } catch (error) {
      // A crashed browser gets one fresh start for this page; a second failure is a real error.
      console.error(`Retrying ${path} in a fresh browser: ${error.message}`);
      await open.browser.close().catch(() => {});
      open = await openBrowser();
      found = await checkPage(open.page, path);
    }
    for (const v of found) violations.push({ page: path, ...v });
  }
} finally {
  await open.browser.close();
}

console.log(JSON.stringify({ pages: all.length, checked: checked.length, violations }));
