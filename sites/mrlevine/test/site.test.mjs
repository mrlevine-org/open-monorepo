// Builds the site and checks that it keeps the old addresses and stays public-safe (root ADR 0015, #443).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

before(() => execSync("hugo --minify --gc", { stdio: "inherit" }));

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const norm = (p) => p.replace(/\\/g, "/");
const markdown = () => walk("content").map(norm).filter((f) => f.endsWith(".md"));
const isDraft = (file) => /^draft: true$/m.test(readFileSync(file, "utf8").split("\n---")[0]);
const pages = () => walk("public").map(norm).filter((f) => f.endsWith("index.html") && !f.includes("/page/") && !f.startsWith("public/examples/")).map((f) => f.slice("public/".length));

test("every lesson and glossary page that isn't a draft keeps its old address", () => {
  let checked = 0;
  for (const file of markdown().filter((f) => /^content\/(courses\/[^/]+|glossary)\/[^/_][^/]*\.md$/.test(f))) {
    const address = file.replace(/^content\//, "").replace(/\.md$/, "");
    assert.equal(existsSync(`public/${address}/index.html`), !isDraft(file), `${address}${isDraft(file) ? " is a draft" : ""}`);
    checked++;
  }
  assert.ok(checked > 380, `only ${checked} pages checked`);
  for (const path of ["courses/computer-science-principles/loops-explore", "courses/artificial-intelligence-foundations/encryption", "glossary/abstraction", "calendar", "search", "units"]) {
    assert.ok(existsSync(`public/${path}/index.html`), path);
  }
});

test("the three courses are there, with the old home page buttons", () => {
  for (const course of ["computer-science-principles", "artificial-intelligence-foundations", "computer-science-discoveries"]) assert.ok(existsSync(`public/courses/${course}/index.html`), course);
  const home = readFileSync("public/index.html", "utf8");
  for (const name of ["AP Computer Science Principles", "Artificial Intelligence in the World", "Computer Fundamentals"]) assert.match(home, new RegExp(name));
});

test("every page has a language, one h1, a skip link, and every image an alt attribute", () => {
  for (const path of pages()) {
    const html = readFileSync(`public/${path}`, "utf8");
    assert.match(html, /<html lang=/, path);
    assert.equal((html.match(/<h1[ >]/g) ?? []).length, 1, `${path}: one h1`);
    assert.match(html, /href=#main|href="#main"/, `${path}: skip link`);
    for (const img of html.match(/<img[^>]*>/g) ?? []) assert.match(img, /\salt[\s=>]/, `${path}: ${img.slice(0, 80)}`);
  }
});

test("no lesson shows an unrendered shortcode, and the custom ones work", () => {
  for (const path of pages()) assert.doesNotMatch(readFileSync(`public/${path}`, "utf8"), /\{\{[<%]/, path);
  const lesson = readFileSync("public/courses/computer-science-principles/loops-explore/index.html", "utf8");
  assert.match(lesson, /<details>/);
  assert.match(lesson, /Iteration<\/strong>|Iteration<\/a><\/strong>/);
  assert.match(lesson, /CC BY-NC-SA 4\.0/);
});

test("videos are named, not linked: no lesson still points at /videos/", () => {
  for (const file of markdown()) assert.doesNotMatch(readFileSync(file, "utf8"), /src="\/videos\//, file);
});

test("nothing private or personal is here: no tests, Canvas or grading files, and no emails or phone numbers in the writing", () => {
  for (const dir of ["assessments", "canvas", "grading"]) assert.ok(!existsSync(dir), `${dir}/ must stay out`);
  for (const file of markdown()) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, `${file}: an email`);
    assert.doesNotMatch(text, /\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/, `${file}: a phone number`);
  }
});
