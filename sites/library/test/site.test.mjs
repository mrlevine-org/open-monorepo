// Builds the site and checks the pages a reader and a screen reader need (#351).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

before(() => execSync("hugo --minify --gc", { stdio: "inherit" }));

const page = (path) => readFileSync(`public/${path}`, "utf8");

test("an entry is served at /<entry>, with no folder in the address", () => {
  assert.ok(existsSync("public/binary/index.html"));
  assert.ok(!existsSync("public/entries"));
});

test("every page has a language, one h1, a skip link and the license", () => {
  for (const path of ["index.html", "binary/index.html", "404.html"]) {
    const html = page(path);
    assert.match(html, /<html lang=/, path);
    assert.equal((html.match(/<h1[ >]/g) ?? []).length, 1, `${path}: one h1`);
    assert.match(html, /href=#main|href="#main"/, `${path}: skip link`);
    assert.match(html, /CC BY-NC-SA 4\.0/, `${path}: license`);
  }
});

test("the home page lists the entry", () => {
  assert.match(page("index.html"), /href="?(https:\/\/library\.heyyy\.website)?\/binary\/"?[ >]/);
});

test("nothing in the library links to the courses site", () => {
  for (const path of ["index.html", "binary/index.html"]) assert.doesNotMatch(page(path), /mrlevine\.com\/courses/);
});
