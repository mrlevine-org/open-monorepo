// Opens pages in a real browser and checks them against WCAG 2.1 AA with axe-core (#34): heyyy's first page, and every
// page of every site. Prints each problem, and fails on any that isn't in accessibility-known.txt, or on a known one
// that's gone, so that list only gets shorter.
//   node scripts/accessibility.mjs <folder of built sites>   each site built by Hugo into its own folder, named after it
// Uses the computer's own Chrome, so nothing is downloaded. Pages load only from the built files, so no outside site can
// slow the check or change its answer.
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright-core";
import heyyy from "../apps/heyyy/src/index.ts";
import { testEnv } from "../apps/heyyy/test/fakes.ts";

const AT_ONCE = 6;
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml" };
// A page that only sends people to another address has nothing to check.
const REDIRECT = /<meta[^>]+http-equiv=["']?refresh["']?/i;

const built = resolve(process.argv[2] ?? "built");
const axe = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

// A site's file for a path, or undefined.
async function fileFor(site, path) {
  const root = join(built, site);
  const wanted = resolve(root, `.${decodeURIComponent(path)}`);
  if (wanted !== root && !wanted.startsWith(root + sep)) return;
  for (const file of path.endsWith("/") ? [join(wanted, "index.html")] : [wanted, join(wanted, "index.html")]) {
    const body = await readFile(file).catch(() => undefined);
    if (body) return { body, contentType: TYPES[extname(file)] };
  }
}

// Every page, at the address its site is built for, so its styles and scripts load from the built files too.
const pages = ["https://heyyy.website/"];
const sites = new Map();
for (const site of (await readdir(built)).sort()) {
  const { origin, hostname } = new URL((await readFile(`sites/${site}/hugo.toml`, "utf8")).match(/^baseURL = "(.+)"/m)[1]);
  sites.set(hostname, site);
  for (const file of (await readdir(join(built, site), { recursive: true })).sort()) {
    if (!file.endsWith(".html") || REDIRECT.test(await readFile(join(built, site, file), "utf8"))) continue;
    pages.push(`${origin}/${file.split(sep).join("/").replace(/(^|\/)index\.html$/, "$1")}`);
  }
}

async function answer(route) {
  const url = new URL(route.request().url());
  if (url.hostname === "heyyy.website") {
    const response = await heyyy.fetch(new Request(url), testEnv());
    return route.fulfill({ status: response.status, contentType: response.headers.get("content-type") ?? undefined, body: Buffer.from(await response.arrayBuffer()) });
  }
  const site = sites.get(url.hostname);
  const file = site && (await fileFor(site, url.pathname));
  return file ? route.fulfill(file) : route.abort();
}

const browser = await chromium.launch({ channel: "chrome" });
const queue = [...pages];
const found = new Map();
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    const context = await browser.newContext({ bypassCSP: true, reducedMotion: "reduce" });
    await context.route("**/*", answer);
    for (let address = queue.shift(); address; address = queue.shift()) {
      const page = await context.newPage();
      await page.goto(address, { waitUntil: "load", timeout: 30_000 });
      await page.evaluate(axe);
      const { violations } = await page.evaluate((values) => globalThis.axe.run(document, { runOnly: { type: "tag", values }, resultTypes: ["violations"] }), TAGS);
      for (const { id, help, nodes } of violations) {
        found.set(`${id} ${address}`, `${help} (${nodes.length}, first: ${nodes[0].target.join(" ")})`);
      }
      await page.close();
    }
  }),
);
await browser.close();

const known = (await readFile(new URL("accessibility-known.txt", import.meta.url), "utf8")).split("\n").filter((line) => line && !line.startsWith("#"));
const added = [...found].filter(([problem]) => !known.includes(problem)).sort();
// Only pages in this run, so one site can be checked by itself.
const fixed = known.filter((problem) => pages.includes(problem.split(" ")[1]) && !found.has(problem));
for (const [problem, help] of added) console.log(`New: ${problem}\n  ${help}`);
for (const problem of fixed) console.log(`Fixed, so take it out of accessibility-known.txt: ${problem}`);
console.log(`${pages.length} pages checked: ${added.length} new problems, ${found.size - added.length} known.`);
process.exitCode = added.length || fixed.length ? 1 : 0;
