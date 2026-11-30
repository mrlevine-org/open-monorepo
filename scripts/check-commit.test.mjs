import { test } from "node:test";
import assert from "node:assert/strict";
import { problem } from "./check-commit.mjs";

test("accepts the rule's own forms", () => {
  for (const ok of [
    "feat(mytextmate): add MORE reply to capped lists",
    "fix(park): count repeat school texts once",
    "chore: set up shared rules and commit check",
    "feat(heyyy)!: sign in with GitHub only",
    "docs(mrlevine): add lists lesson\n\nWhy: students asked for it.",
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
