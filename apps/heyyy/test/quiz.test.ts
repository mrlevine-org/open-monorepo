import assert from "node:assert/strict";
import { test } from "node:test";
import { answerFrom, cleanOptions } from "../src/click-quiz.ts";
import { ideasSection, withSection } from "../src/brief.ts";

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

test("withSection replaces a section, or adds it before the rest", () => {
  assert.equal(withSection("# X\n\n## Rules\n\n- a\n\n## About\n\nold\n", "About", "new"), "# X\n\n## Rules\n\n- a\n\n## About\n\nnew\n");
  assert.equal(withSection("# X\n\n## Rules\n\n- a\n", "About", "new"), "# X\n\n## About\n\nnew\n\n## Rules\n\n- a\n");
});

test("the Ideas section is rewritten with the recommended idea first, and nothing else moves", () => {
  const ideas = cleanOptions([
    { label: "Add an About page", description: "Say who you are.", recommended: false },
    { label: "Add a menu", description: "", recommended: true },
  ])!;
  const brief = withSection(
    "# Potato\n\n## About\n\n- For: Selling potatoes\n\n## Rules\n\n- Keep it simple.\n\n## Ideas\n\nold\n\n## Up next\n\n- Something\n",
    "Ideas",
    ideasSection(ideas),
  );
  assert.match(brief, /## Ideas\n\n- Add a menu\n- Add an About page: Say who you are\.\n\n## Up next\n/);
  assert.match(brief, /^# Potato\n\n## About\n/);
});
