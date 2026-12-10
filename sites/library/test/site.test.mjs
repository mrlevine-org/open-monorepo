// Builds the site and checks the pages a reader and a screen reader need (#351).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

// Standards (#353): build a copy of the site with one entry's front matter changed.

function buildWith(standards) {
  const root = mkdtempSync(join(tmpdir(), "library-"));
  const site = join(root, "sites", "library");
  cpSync(".", site, { recursive: true, filter: (src) => !/[\\/](public|resources|node_modules)$/.test(src) });
  cpSync("../../packages/theme", join(root, "packages", "theme"), { recursive: true, filter: (src) => !/[\\/](public|resources)$/.test(src) });
  writeFileSync(join(site, "content/entries/sample.md"), `---\ntitle: Sample\nslug: sample\nstandards:\n${standards}\n---\n\nText.\n`);
  const run = spawnSync("hugo", ["--source", site, "--destination", join(root, "out")], { encoding: "utf8" });
  const html = run.status === 0 ? readFileSync(join(root, "out/sample/index.html"), "utf8") : "";
  return { ok: run.status === 0, log: run.stdout + run.stderr, html };
}

test("Binary shows its AP IDs and no CSTA standard, since CSTA 2026 has none for it", () => {
  const html = page("binary/index.html");
  assert.match(html, /1\.4\.A, 1\.4\.B/);
  assert.match(html, /DAT-1\.A, DAT-1\.B, DAT-1\.C/);
  assert.doesNotMatch(html, /CSTA 2026/);
});

test("a CSTA standard shows with CSTA's own text and credit", () => {
  const { ok, log, html } = buildWith("  csta: [HS-ALG-PS-05]");
  assert.ok(ok, log);
  assert.match(html, /HS-ALG-PS-05/);
  assert.match(html, /CC BY-NC-SA 4\.0/);
});

test("an unknown CSTA ID or a malformed AP ID fails the build", () => {
  const csta = buildWith("  csta: [HS-XXX-YY-99]");
  assert.equal(csta.ok, false);
  assert.match(csta.log, /isn't a CSTA 2026 standard/);
  const ap = buildWith("  ap: [1-4-A]");
  assert.equal(ap.ok, false);
  assert.match(ap.log, /should look like 1\.4\.A/);
  const exam = buildWith("  ap_exam_2027: [DAT1A]");
  assert.equal(exam.ok, false);
  assert.match(exam.log, /should look like DAT-1\.A/);
});

test("Binary's video has English captions and credits Code.org (root ADR 0014)", () => {
  const html = page("binary/index.html");
  assert.match(html, /<video[^>]*aria-label=/);
  assert.match(html, /<track[^>]*kind=captions[^>]*srclang=en/);
  assert.match(html, /media\.mrlevine\.com\/videos\/how-computers-work-data-and-binary\.vtt/);
  assert.match(html, /Code\.org/);
});
