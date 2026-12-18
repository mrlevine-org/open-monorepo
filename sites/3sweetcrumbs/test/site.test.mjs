// Builds the site and checks what a customer, a screen reader and a public repo need (#107).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Built without her phone number, as the agent's checks are: the pages must read fine with it empty (#771).
before(() => execSync("hugo --minify --gc --cleanDestinationDir", { stdio: "inherit", env: { ...process.env, HUGO_PARAMS_PHONE: "", HUGO_PARAMS_PHONELINK: "" } }));

const page = (path) => readFileSync(`public/${path}`, "utf8");
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const files = (dir) => walk(dir).map((f) => f.replace(/\\/g, "/"));
const pages = () => files("public").filter((f) => f.endsWith("index.html")).map((f) => f.slice("public/".length));

test("every page a customer uses is there", () => {
  for (const path of ["index.html", "cake-cart/index.html", "sourdough/index.html", "booking-received/index.html", "order-received/index.html"]) assert.ok(existsSync(`public/${path}`), path);
});

test("every page has a language, one h1 and a skip link", () => {
  for (const path of pages().filter((p) => !p.includes("/page/"))) {
    const html = page(path);
    assert.match(html, /<html lang=/, path);
    assert.equal((html.match(/<h1[ >]/g) ?? []).length, 1, `${path}: one h1`);
    assert.match(html, /href=#main|href="#main"/, `${path}: skip link`);
  }
});

test("every image has an alt attribute, and every photo in a page's folder says what it shows (ADR 0023)", () => {
  for (const path of pages()) {
    const html = page(path);
    for (const img of html.match(/<img[^>]*>/g) ?? []) assert.match(img, /\salt[\s=>]/, `${path}: ${img.slice(0, 80)}`);
    // The logo in the header is decorative; a page's own photos live in its folder (/<page>/images/…).
    for (const img of (html.match(/<img[^>]*src=[^ >]*\/[^ >\/]+\/images\/[^>]*>/gi) ?? []).filter((tag) => !/\/images\/logo/.test(tag))) {
      assert.doesNotMatch(img, /\salt(?:=""|=''|\s|>)/, `${path}: a photo has no alt text: ${img.slice(0, 80)}`);
    }
  }
});

test("every photo a page shows is there, so removing or swapping one can't leave a broken picture (ADR 0023)", () => {
  for (const path of pages()) {
    for (const src of [...page(path).matchAll(/<img[^>]*?\ssrc=("[^"]*"|[^\s>]*)/g)].map((m) => m[1].replace(/^"|"$/g, ""))) {
      if (/^([a-z]+:|\/\/|data:)/i.test(src)) continue;
      const file = src.startsWith("/") ? `public${src}` : join("public", dirname(path), src);
      assert.ok(existsSync(decodeURIComponent(file.split(/[?#]/)[0])), `${path}: the photo ${src} isn't there`);
    }
  }
});

test("the sourdough menu lists every loaf from the page, in its tier, and the order form offers the same loaves", () => {
  const front = readFileSync("content/sourdough/index.md", "utf8");
  const names = [...front.matchAll(/^\s+- name: (.+)$/gm)].map((m) => m[1].trim());
  assert.ok(names.length >= 10, "the menu has loaves");
  const html = page("sourdough/index.html");
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\!]/g, "\\$&").replace(/'/g, "(?:'|&#39;)");
    assert.match(html, new RegExp(`<strong>${escaped}</strong>`), `${name} is on the menu`);
    assert.match(html, new RegExp(`name="?${escaped.replace(/&/g, "&amp;")}(?:, [^"(]+)? \\(\\$\\d+\\)"?`), `${name} is on the order form`);
  }
});

test("both forms post to heyyy, name their thank-you page and carry the spam trap (heyyy ADR 0019)", () => {
  for (const [path, thanks] of [["sourdough/index.html", "/order-received/"], ["cake-cart/index.html", "/booking-received/"]]) {
    const html = page(path);
    assert.match(html, /<form[^>]*action="?\/api\/form"?/, `${path}: posts to /api/form`);
    assert.match(html, new RegExp(`name="?_thanks"? value="?${thanks}"?`), `${path}: thank-you page`);
    assert.ok(existsSync(`public${thanks}index.html`), `${thanks} exists`);
    assert.match(html, /name="?website"?[^>]*tabindex="?-1"?/, `${path}: spam trap`);
  }
});

test("every form field has a visible label", () => {
  for (const path of ["sourdough/index.html", "cake-cart/index.html"]) {
    for (const input of page(path).match(/<(input|select|textarea)\b[^>]*>/g) ?? []) {
      if (/type="?(hidden|submit)"?/.test(input) || /name="?website"?/.test(input)) continue;
      assert.match(input, /name=/, `${path}: ${input.slice(0, 60)}`);
    }
    // Each is wrapped in its label, so a screen reader reads the question with the field.
    const html = page(path).replace(/<script[\s\S]*?<\/script>/g, "");
    assert.equal((html.match(/<(input|select|textarea)\b/g) ?? []).length - (html.match(/type="?hidden"?/g) ?? []).length, (html.match(/<label\b[^>]*>(?:(?!<\/label>)[\s\S])*?<(input|select|textarea)\b/g) ?? []).length, `${path}: every field sits in a label`);
  }
});

test("no phone number or email is in the repo or the built pages (root rule: it's public)", () => {
  const sources = [...files("content"), ...files("layouts"), ...files("assets"), "hugo.toml", "CLAUDE.md"].filter((f) => /\.(md|html|css|toml)$/.test(f));
  const built = files("public").filter((f) => f.endsWith(".html"));
  for (const file of [...sources, ...built]) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[A-Za-z]{2,}\b/, `${file}: an email`);
    assert.doesNotMatch(text, /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|tel:\+?\d/, `${file}: a phone number`);
  }
});

test("no photo is bigger than 1,400 px, and none keeps its metadata (location, device)", () => {
  for (const file of files("content").filter((f) => /\.jpe?g$/i.test(f))) {
    const bytes = readFileSync(file);
    assert.ok(!bytes.includes(Buffer.from("Exif\0\0")), `${file}: has EXIF metadata`);
    let width = 0;
    for (let i = 2; i < bytes.length - 9; ) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xc3) { width = Math.max(bytes.readUInt16BE(i + 5), bytes.readUInt16BE(i + 7)); break; }
      i += 2 + bytes.readUInt16BE(i + 2);
    }
    assert.ok(width > 0 && width <= 1400, `${file}: ${width} px`);
  }
});

test("every event video on the cake cart page has a poster, a captions track and a label (root ADR 0014)", () => {
  const front = readFileSync("content/cake-cart/index.md", "utf8");
  const names = [...front.matchAll(/^\s+- name: (3sweetcrumbs-.+)$/gm)].map((m) => m[1].trim());
  assert.ok(names.length >= 1, "the page lists event videos");
  const html = page("cake-cart/index.html");
  for (const name of names) {
    assert.match(html, new RegExp(`/videos/${name}\\.mp4`), `${name} video`);
    assert.match(html, new RegExp(`poster="?https://media\\.mrlevine\\.com/videos/${name}\\.jpg`), `${name} poster`);
    assert.match(html, new RegExp(`<track[^>]*kind="?captions"?[^>]*/videos/${name}\\.vtt`), `${name} captions`);
  }
  assert.equal((html.match(/<video[^>]*aria-label=/g) || []).length, names.length, "every video has a label");
});

test("the cake cart's big photo is height-capped like the old site's, and the home page's area line sits under the tagline", () => {
  assert.match(page("cake-cart/index.html"), /<img[^>]*class="?content-photo"?/);
  const home = page("index.html");
  assert.ok(home.indexOf("home-tagline") < home.indexOf("home-area") && home.indexOf("home-area") < home.indexOf("home-intro"), "tagline, then area line, then intro");
});
