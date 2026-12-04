import assert from "node:assert/strict";
import { test } from "node:test";
import { partsMessage } from "../src/index.ts";
import { splitRequest } from "../src/split.ts";

const brain = (answer: unknown) => ({ parts: async () => answer });

test("a request the AI can't split, or finds one thing, keeps the owner's own words", async () => {
  const request = "Make the welcome friendlier, please";
  assert.deepEqual(await splitRequest(brain(null), request), [request]);
  assert.deepEqual(await splitRequest(brain("not a list"), request), [request]);
  assert.deepEqual(await splitRequest(brain(["Make the welcome friendlier"]), request), [request]);
  const failing = { parts: async () => { throw new Error("AI down"); } };
  assert.deepEqual(await splitRequest(failing, request), [request]);
});

test("parts are tidied, and empty or odd ones dropped", async () => {
  assert.deepEqual(await splitRequest(brain(["  Add an  About page ", "", 7, "Make the colors warmer"]), "x"), ["Add an About page", "Make the colors warmer"]);
  const many = Array.from({ length: 15 }, (_, i) => `Part ${i}`);
  assert.equal((await splitRequest(brain(many), "x")).length, 10);
});

test("a split request's message says what's live, what heyyy couldn't do, and what it never started", () => {
  assert.equal(
    partsMessage(["A", "B", "C"], ["Did A."], [{ part: "B", reason: "heyyy's AI isn't answering just now." }], true),
    "1 of 3 changes are live.\n- Did A.\nheyyy couldn't do “B”: heyyy's AI isn't answering just now.\nheyyy stopped before “C”. Ask again in a minute.",
  );
  assert.equal(partsMessage(["A", "B"], ["Did A.", "Did B."], [], false), "All 2 changes are saved.\n- Did A.\n- Did B.");
});

test("a split request's message says which extra parts were saved in Up next", () => {
  assert.equal(partsMessage(["A", "B", "C"], ["Did A.", "Did B.", "Did C."], [], true, ["D", "E"]), "All 3 changes are live.\n- Did A.\n- Did B.\n- Did C.\nSaved in Up next, first in your list: “D”, “E”.");
});
