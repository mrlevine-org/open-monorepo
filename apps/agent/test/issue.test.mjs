import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { problem } from "../../../scripts/check-commit.mjs";
import { bodyFrom, promptFor, settings, summaryFrom, titleFrom, whyNot } from "../job/issue.mjs";

const changed = (...files) => files.map((file) => ({ file, mode: "100644" }));
const issue = { number: 12, title: "heyyy: Keep the menu open on phones." };

test("a change outside what the agent may touch never becomes a pull request", () => {
  assert.equal(whyNot(changed("apps/heyyy/src/a.ts", "apps/heyyy/test/a.test.ts")), null);
  assert.match(whyNot([]), /changed nothing/);
  for (const file of ["apps/agent/box.mjs", "scripts/private-check.mjs", ".github/workflows/x.yml", "apps/heyyy/migrations/1.sql", "apps/heyyy/CLAUDE.md"]) assert.match(whyNot(changed("apps/heyyy/src/a.ts", file)), /may not change/, file);
  assert.match(whyNot([{ file: "sites/mrlevine/x", mode: "120000" }]), /a link/);
  assert.match(whyNot(changed("apps/heyyy/a.ts", "apps/mytextmate/a.ts")), /more than one app/);
});

test("the title is the model's when it follows the rule, and made from the issue when it doesn't", () => {
  const files = ["apps/heyyy/src/a.ts"];
  assert.equal(titleFrom("Done.\nTITLE: fix(heyyy): hold the menu open", files, issue), "fix(heyyy): hold the menu open");
  assert.equal(titleFrom("**TITLE: fix(heyyy): hold the menu open**", files, issue), "fix(heyyy): hold the menu open");
  assert.equal(titleFrom("TITLE: Fixed it and more.", files, issue), "fix(heyyy): keep the menu open on phones");
  assert.equal(titleFrom("", files, { number: 12, title: "This and that" }), "fix(heyyy): answer issue 12");
  for (const said of ["", "TITLE: fix(mytextmate): wrong app"]) assert.equal(problem(titleFrom(said, files, issue), files), null);
});

test("the description closes the issue, says what changed, and leaves the title line out", () => {
  assert.equal(summaryFrom("Kept it open.\nTITLE: fix(heyyy): x"), "Kept it open.");
  const body = bodyFrom({ issue, summary: "Kept it open.", model: "qwen3.8-27b", minutes: 4.5, cost: 0.112, timedOut: true });
  assert.match(body, /^Closes #12\n\nKept it open\.\n\nMade by the agent .* in 4\.5 minutes for \$0\.11 .*ran out of time/s);
});

test("the prompt holds the issue, and every label's model has a price", () => {
  assert.match(promptFor({ ...issue, body: "It closes by itself." }), /# Issue #12: heyyy: Keep.*It closes by itself\./s);
  const { models } = JSON.parse(readFileSync(join(import.meta.dirname, "../trial/trial.json"), "utf8"));
  for (const { model, cap } of Object.values(settings.labels)) assert.ok(models[model].price && cap > 0);
});
