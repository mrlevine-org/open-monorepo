import assert from "node:assert/strict";
import test from "node:test";
import { upNextSection } from "../src/brief.ts";
import type { Option } from "../src/click-quiz.ts";
import { nextUpNext, withUpNext } from "../src/up-next.ts";

const ideas: Option[] = [
  { label: "Add an About page", description: "", recommended: true },
  { label: "Change the colors", description: "", recommended: false },
  { label: "Add hours", description: "", recommended: false },
];

test("the tapped item leaves Up next and new extras go last, without repeats", () => {
  assert.deepEqual(nextUpNext(["A", "B"], "A", ["C", "b", "D"]), ["B", "C", "D"]);
  assert.deepEqual(nextUpNext(["A"], null, []), ["A"]);
  assert.equal(nextUpNext([], null, Array.from({ length: 14 }, (_, i) => `Part ${i}`)).length, 10);
});

test("Up next comes first among the options, two at most, and the ideas keep their tag", () => {
  const options = withUpNext(ideas, ["A", "B", "C"]);
  assert.deepEqual(options.map((option) => option.label), ["A", "B", "Add an About page", "Change the colors"]);
  assert.equal(options[0].description, "Up next: you asked for this earlier.");
  assert.deepEqual(options.map((option) => option.recommended), [false, false, true, false]);
  assert.deepEqual(withUpNext(ideas, []), ideas);
  assert.equal(withUpNext(ideas, ["Add an About page"]).length, 3);
});

test("the brief's Up next section lists them, or says nothing waits", () => {
  assert.equal(upNextSection(["A", "B"]), "- A\n- B");
  assert.equal(upNextSection([]), "(Extra parts of requests, waiting their turn.)");
});
