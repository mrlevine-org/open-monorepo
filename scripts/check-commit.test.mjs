import { test } from "node:test";
import assert from "node:assert/strict";
import { problem, issueProblem, attributionProblem } from "./check-commit.mjs";

test("accepts the rule's own forms", () => {
  for (const ok of [
    "feat(mytextmate): add MORE reply to capped lists",
    "fix(park): count repeat school texts once",
    "chore: add commit message check",
    "feat(heyyy)!: sign in with GitHub only",
    "docs(mrlevine): add lists lesson\n\nWhy: students asked for it, and it's short.",
    "feat(heyyy): handle a brand new site",
    "Merge branch 'main' into feat-signin",
    'Revert "feat(park): add the bedroom"',
  ]) assert.equal(problem(ok), null, ok);
});

test("refuses what breaks it", () => {
  for (const bad of [
    "add MORE reply",
    "feature(mytextmate): add MORE reply",
    "feat(MyTextMate): add MORE reply",
    "feat(mytextmate): Add MORE reply",
    "feat(mytextmate): add MORE reply.",
    "feat(mytextmate):add MORE reply",
    `feat: ${"x".repeat(70)}`,
  ]) assert.notEqual(problem(bad), null, bad);
});

test("refuses two changes in one summary", () => {
  for (const bad of [
    "chore: set up shared rules and commit check",
    "feat(heyyy): add sign-in And repo list",
    "fix(park): fix sky & grass",
  ]) assert.notEqual(problem(bad), null, bad);
});

test("a scope may only change its own folder", () => {
  const ok = [
    ["feat(heyyy): add sign-in", ["apps/heyyy/src/index.ts", "package-lock.json"]],
    ["feat(canvas): add rubric posting", ["packages/canvas/src/rubric.ts"]],
    ["chore: add commit message check", ["scripts/check-commit.mjs", ".github/workflows/commits.yml", "CLAUDE.md"]],
    ["feat(library): add the binary entry", ["sites/library/content/entries/binary.md"]],
  ];
  for (const [message, files] of ok) assert.equal(problem(message, files), null, message);
  const bad = [
    ["feat(heyyy): add sign-in", ["apps/heyyy/src/index.ts", "apps/park/src/town.ts"]],
    ["feat(heyyy): add sign-in", ["apps/heyyy/src/index.ts", "CLAUDE.md"]],
    ["feat(heyyy): add sign-in", ["apps/heyyyy/src/index.ts"]],
    ["chore: tidy up", ["apps/heyyy/package.json"]],
    ["chore: tidy up", ["sites/library/hugo.toml"]],
    ["feat(library): add an entry", ["sites/courses/content/csp.md"]],
    ["feat(canvas): add rubric posting", ["packages/canvas/src/rubric.ts", "apps/mrlevine/grade.ts"]],
  ];
  for (const [message, files] of bad) assert.notEqual(problem(message, files), null, `${message} ${files}`);
});

test("a pull request closes exactly one issue", () => {
  for (const ok of ["Closes #3", "Adds the check.\n\nfixes #12", "Resolved #7, see Closes #7 above"]) {
    assert.equal(issueProblem(ok), null, ok);
  }
  for (const bad of ["", null, "Adds the check. See #3.", "Closes #3\nCloses #4", "Fixes #1 and resolves #2"]) {
    assert.notEqual(issueProblem(bad), null, String(bad));
  }
});

test("refuses AI attribution in a commit message or a pull request description", () => {
  for (const bad of [
    "feat(heyyy): add a thing\n\nCo-Authored-By: Claude <noreply@anthropic.com>",
    "feat(heyyy): add a thing\n\nco-authored-by: Claude Opus 5.5 <x@y.z>",
    "feat(heyyy): add a thing\n\nGenerated with [Claude Code](https://claude.com/claude-code)",
  ]) {
    assert.notEqual(problem(bad), null, bad);
    assert.notEqual(attributionProblem(bad), null, bad);
  }
  assert.notEqual(attributionProblem("Closes #1\n\nGenerated with Claude Code"), null);
});

test("a person as co-author is fine, and so is talking about Claude", () => {
  assert.equal(problem("feat(heyyy): add a thing\n\nCo-authored-by: Sam <sam@example.com>"), null);
  assert.equal(problem("docs: explain how Claude Code runs on requests"), null);
  assert.equal(attributionProblem("Closes #1\n\nThe agent is Claude Code."), null);
});
