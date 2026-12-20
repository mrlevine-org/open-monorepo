// Builds the site and checks that its pages are the policy and terms in packages/legal, and read well (#624).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

before(() => execSync("hugo --minify --gc --cleanDestinationDir", { stdio: "inherit" }));

const page = (path) => readFileSync(`public/${path}`, "utf8");
const source = (name) => readFileSync(`../../packages/legal/${name}.md`, "utf8");
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&rsquo;/g, "'").replace(/\s+/g, " ");

test("every page has a language, one h1 and a skip link", () => {
  for (const path of ["index.html", "privacy/index.html", "terms/index.html"]) {
    const html = page(path);
    assert.match(html, /<html lang=/, path);
    assert.equal((html.match(/<h1[ >]/g) ?? []).length, 1, `${path}: one h1`);
    assert.match(html, /href=#main|href="#main"/, `${path}: skip link`);
  }
});

test("each page shows every section of its source, so a section added there can't go missing here", () => {
  for (const name of ["privacy", "terms"]) {
    const html = page(`${name}/index.html`);
    const headings = [...html.matchAll(/<h2[^>]*>(.*?)<a hidden/g)].map((m) => text(m[1]).trim());
    const wanted = [...source(name).matchAll(/^## (.+)$/gm)].map((m) => m[1]).filter((h) => !h.startsWith("Intro:"));
    assert.ok(wanted.length >= 5, `${name}: found its sections`);
    for (const heading of wanted) assert.ok(headings.some((h) => h === heading.replace(/’/g, "'")), `${name}: "${heading}"`);
  }
});

test("each page opens with this site's own intro and none of another product's", () => {
  for (const name of ["privacy", "terms"]) {
    const html = page(`${name}/index.html`);
    assert.match(text(html), /means me, Mr\. Levine|run by me, Mr\. Levine/, `${name}: its intro`);
    assert.doesNotMatch(html, /Intro:|<!--|raw HTML omitted/, `${name}: no source scaffolding`);
    assert.doesNotMatch(text(html), /MyTextMate, from Lazy Texts, LLC, texts you/, `${name}: not MyTextMate's intro`);
  }
});

test("each page says when it was last updated, and how to reach us", () => {
  for (const name of ["privacy", "terms"]) {
    const html = text(page(`${name}/index.html`));
    assert.match(html, /Last updated: \w+ \d{1,2}, \d{4}/, `${name}: date`);
    assert.match(html, /privacy@mrlevine\.org/, `${name}: contact`);
  }
});

test("the home page links to both", () => {
  const html = page("index.html");
  assert.match(html, /href=\/?privacy\/?[ >]|href="\/privacy\/"/);
  assert.match(html, /href=\/?terms\/?[ >]|href="\/terms\/"/);
});
