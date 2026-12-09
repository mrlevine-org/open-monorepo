// Builds the courses site and checks what students open it for (#352).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

before(() => execFileSync("hugo", ["--minify", "--gc", "--quiet"], { stdio: "inherit" }));

const page = (path) => readFileSync(`public/${path}`, "utf8");
const text = (path) => page(path).match(/<main[\s\S]*<\/main>/)[0].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

test("a course shows its current unit", () => {
  assert.match(text("courses/ap-csp/index.html"), /Now on: Binary and data \(quarter 3, unit 1\)/);
  assert.match(page("courses/ap-csp/index.html"), /href="?\/courses\/ap-csp\/binary-and-data\/"?/);
});

test("a unit lists its library entries and its gradables", () => {
  const unit = page("courses/ap-csp/binary-and-data/index.html");
  assert.match(unit, /href="?https:\/\/library\.heyyy\.website\/binary\/"?/);
  assert.match(text("courses/ap-csp/binary-and-data/index.html"), /Quiz: .*Test: .*Classwork: /);
  assert.match(text("courses/ap-csp/binary-and-data/index.html"), /due at the end of the quarter/);
});

test("every page has a language, one h1 and a skip link", () => {
  for (const path of ["index.html", "courses/index.html", "courses/ap-csp/index.html", "courses/ap-csp/binary-and-data/index.html", "404.html"]) {
    const html = page(path);
    assert.match(html, /<html lang="?en/, path);
    assert.equal((html.match(/<h1[ >]/g) ?? []).length, 1, `${path}: one h1`);
    assert.match(html, /skip-link/, path);
  }
});

test("a unit that breaks the rules fails the build", () => {
  const copy = mkdtempSync(join(tmpdir(), "courses-"));
  cpSync(".", copy, { recursive: true, filter: (src) => !/[\\/](public|resources|node_modules)$/.test(src) });
  // The theme sits two folders up, so keep the copy at the same depth.
  const nested = mkdtempSync(join(tmpdir(), "x-"));
  const site = join(nested, "a", "b");
  cpSync(copy, site, { recursive: true });
  cpSync("../../packages", join(nested, "packages"), { recursive: true, filter: (src) => !/[\\/](public|resources)$/.test(src) });
  const unit = join(site, "content/courses/ap-csp/binary-and-data.md");
  writeFileSync(unit, readFileSync(unit, "utf8").replace(/  quiz: .*\n/, ""));
  const run = spawnSync("hugo", ["--source", site, "--destination", join(nested, "out")], { encoding: "utf8" });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr + run.stdout, /exactly 1 quiz, 1 test and at least 1 classwork/);
});
