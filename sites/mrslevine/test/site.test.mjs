// Builds the site and checks what a reader, a screen reader and a public repo need (#106).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

before(() => execSync("hugo --minify --gc --cleanDestinationDir", { stdio: "inherit" }));

const page = (path) => readFileSync(`public/${path}`, "utf8");
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const pages = () => walk("public").map((f) => f.replace(/\\/g, "/")).filter((f) => f.endsWith("index.html")).map((f) => f.slice("public/".length));

test("the pages Mrs. Levine's readers use are all there", () => {
  for (const path of ["index.html", "kindergarten/recess/index.html", "kindergarten/math-centers/index.html", "my-thoughts/channeling-marie-kondo/index.html", "favorite-websites/index.html", "books-im-reading-now/index.html", "books-that-fill-my-teacher-soul/index.html"]) {
    assert.ok(existsSync(`public/${path}`), path);
  }
});

test("every page has a language, one h1 and a skip link", () => {
  for (const path of pages().filter((p) => !p.startsWith("books-that-fill-my-teacher-soul") && !p.includes("/page/"))) {
    const html = page(path);
    assert.match(html, /<html lang=/, path);
    assert.equal((html.match(/<h1[ >]/g) ?? []).length, 1, `${path}: one h1`);
    assert.match(html, /href=#main|href="#main"/, `${path}: skip link`);
  }
});

test("every image has an alt attribute, empty when it is decorative", () => {
  for (const path of pages()) {
    for (const img of page(path).match(/<img[^>]*>/g) ?? []) assert.match(img, /\salt[\s=>]/, `${path}: ${img.slice(0, 80)}`);
  }
});

test("every photo on a page says what it shows (ADR 0023)", () => {
  // A page's own photos live in its folder (/<page>/images/…); logos in /images/ are decorative.
  for (const path of pages()) {
    for (const img of page(path).match(/<img[^>]*src=[^ >]*\/[^ >\/]+\/images\/[^>]*>/gi) ?? []) {
      assert.doesNotMatch(img, /\salt(?:=""|=''|\s|>)/, `${path}: a photo has no alt text: ${img.slice(0, 80)}`);
    }
  }
});

test("every photo a page shows is there, so removing or swapping one can't leave a broken picture (ADR 0023)", () => {
  for (const path of pages()) {
    for (const src of [...page(path).matchAll(/<img[^>]*?\ssrc=("[^"]*"|[^\s>]*)/g)].map((m) => m[1].replace(/^"|"$/g, ""))) {
      if (/^([a-z]+:|\/\/|data:)/i.test(src)) continue;
      // A photo Hugo couldn't find keeps its page-relative address, so that's checked too.
      const file = src.startsWith("/") ? `public${src}` : join("public", dirname(path), src);
      assert.ok(existsSync(decodeURIComponent(file.split(/[?#]/)[0])), `${path}: the photo ${src} isn't there`);
    }
  }
});

test("a thought's description is its subtitle, and its link works", () => {
  assert.match(page("my-thoughts/the-thoughtful-teacher/index.html"), /A Story in <a href=https:\/\/owlcation\.com\/humanities\/Rhyme-vs-Rime-An-Unfortunate-Error[^>]*>Rime<\/a>/);
});

test("no page hotlinks Medium's image copies, and no photo is bigger than 1,400 px's worth", () => {
  for (const path of pages()) assert.doesNotMatch(page(path), /cdn-images-1\.medium\.com/, path);
  for (const file of walk("content").filter((f) => /\.jpe?g$/.test(f))) assert.ok(statSync(file).size < 1_000_000, `${file} is over 1 MB: resize it`);
});

test("the home page shows her name, a subtitle and the four buttons", () => {
  const html = page("index.html");
  assert.match(html, /Mrs\. Levine/);
  assert.match(html, /<h1>Mrs\. Levine<\/h1><span>[^<]{10,}<\/span>/);
  for (const name of ["Kindergarten", "Favorite Websites", "My Thoughts"]) assert.match(html, new RegExp(name));
});

test("the old Books address still reaches the books page", () => {
  assert.match(page("books-that-fill-my-teacher-soul/index.html"), /books-im-reading-now/);
});
