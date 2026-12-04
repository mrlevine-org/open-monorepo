import assert from "node:assert/strict";
import { test } from "node:test";
import { agents, boilerplate } from "../src/boilerplate.ts";
import { answerFrom, cleanOptions } from "../src/click-quiz.ts";
import { ideasSection, withSection } from "../src/brief.ts";
import { aboutSection, optionsFor, QUESTIONS } from "../src/quiz.ts";

test("AI options are trimmed to 2 to 4, without repeats, with exactly one recommended listed first", () => {
  const options = cleanOptions([
    { label: "  Sell   cakes ", description: "Take orders.", recommended: false },
    { label: "sell cakes", description: "again" },
    { label: "", description: "no label" },
    { label: "Share recipes", description: "Post what you bake.", recommended: true },
    { label: "News", description: "", recommended: true },
    { label: "Fifth", description: "" },
    { label: "Sixth", description: "" },
  ])!;
  assert.deepEqual(options, [
    { label: "Share recipes", description: "Post what you bake.", recommended: true },
    { label: "Sell cakes", description: "Take orders.", recommended: false },
    { label: "News", description: "", recommended: false },
    { label: "Fifth", description: "", recommended: false },
  ]);
  // None marked: the first is recommended.
  assert.equal(cleanOptions([{ label: "A" }, { label: "B" }])![0].recommended, true);
  // Too few, or not a list: no options, so heyyy uses its own.
  assert.equal(cleanOptions([{ label: "Only one" }]), null);
  assert.equal(cleanOptions("nope"), null);
});

test("what's typed wins, then the picked option, else nothing", () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries(fields)) data.set(k, v);
    return data;
  };
  assert.equal(answerFrom(form({ choice: "Showing my work or hobby" }), 200), "Showing my work or hobby");
  assert.equal(answerFrom(form({ choice: "Showing my work or hobby", other: " A  bakery " }), 200), "A bakery");
  assert.equal(answerFrom(form({ choice: "   ", other: "" }), 200), null);
  assert.equal(answerFrom(form({ other: "x".repeat(300) }), 200)!.length, 200);
  assert.equal(answerFrom(form({}), 200), null);
});

test("on a several-answer question, every pick and what's typed count, once each", () => {
  const data = new FormData();
  data.append("choice", "Customers nearby");
  data.append("choice", " Family and  friends ");
  data.append("choice", "Customers nearby");
  data.set("other", "My church group");
  assert.equal(answerFrom(data, 200, true), "Customers nearby, Family and friends, My church group");
  // One answer only: typing still wins.
  assert.equal(answerFrom(data, 200), "My church group");
  const none = new FormData();
  none.set("other", " ");
  assert.equal(answerFrom(none, 200, true), null);
});

test("the start quiz's answers are the About section of a new site's first brief", () => {
  const brief = boilerplate("potato", "Potato", aboutSection(["Selling potatoes", "Neighbours", "Order a sack"]))["AGENTS.md"];
  assert.match(brief, /^# Potato\n\n## About\n\n- For: Selling potatoes\n- Visitors: Neighbours\n- Visitors should: Order a sack\n\n## Rules\n\n\(Only what/);
  assert.doesNotMatch(brief, /Not written yet/);
  assert.match(brief, /## Up next\n\n\(Extra parts of requests, waiting their turn\.\)\n$/);
  // Without answers, the placeholder stays.
  assert.match(boilerplate("potato", "Potato")["AGENTS.md"], /Not written yet/);
  // About last in the file, or missing altogether.
  assert.equal(withSection("# X\n\n## Rules\n\n- a\n\n## About\n\nold\n", "About", "new"), "# X\n\n## Rules\n\n- a\n\n## About\n\nnew\n");
  assert.equal(withSection("# X\n\n## Rules\n\n- a\n", "About", "new"), "# X\n\n## About\n\nnew\n\n## Rules\n\n- a\n");
});

test("when the AI fails or makes no sense, the fixed options are used", async () => {
  const context = { earlier: [], otherSites: [] };
  assert.equal(await optionsFor({ options: async () => null }, QUESTIONS[1], context), QUESTIONS[1].fallback);
  assert.equal(
    await optionsFor({ options: async () => { throw new Error("down"); } }, QUESTIONS[1], context),
    QUESTIONS[1].fallback,
  );
  // A fixed question never asks the AI.
  let asked = false;
  assert.equal(await optionsFor({ options: async () => ((asked = true), null) }, QUESTIONS[0], context), QUESTIONS[0].fallback);
  assert.equal(asked, false);
});

test("the Ideas section is rewritten with the recommended idea first, and nothing else moves", () => {
  const ideas = cleanOptions([
    { label: "Add an About page", description: "Say who you are.", recommended: false },
    { label: "Add a menu", description: "", recommended: true },
  ])!;
  const brief = withSection(agents("Potato"), "Ideas", ideasSection(ideas));
  assert.match(brief, /## Ideas\n\n- Add a menu\n- Add an About page: Say who you are\.\n\n## Up next\n/);
  assert.match(brief, /^# Potato\n\n## About\n/);
});
