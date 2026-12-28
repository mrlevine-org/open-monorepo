import assert from "node:assert/strict";
import test from "node:test";
import { addedLines, findPrivate, hasPlace, photoCode, photoProblems, postedText } from "./private-check.mjs";

// Everything here is made up, and split up so this file passes its own check.
const at = "@", dash = "-";

test("keys, emails and phone numbers are found", () => {
  assert.deepEqual(findPrivate(`token gh${"p_"}${"a1".repeat(18)}`), ["a key or token"]);
  assert.deepEqual(findPrivate(`-----BEGIN RSA ${"PRIVATE"} KEY-----`), ["a key or token"]);
  assert.deepEqual(findPrivate(`write to jo.smith${at}school.edu`), ["an email address"]);
  for (const phone of [`954${dash}234${dash}9876`, `(954) 234${dash}9876`, `+1954${"2349876"}`]) assert.deepEqual(findPrivate(`call ${phone}`), ["a phone number"], phone);
});

test("made-up and public ones are fine", () => {
  for (const text of ["owner@example.com", "x@lab.example", "info@mytextmate.com", "1+bot@users.noreply.github.com", "call 954-555-0123", "+15555550100", "run 52363968664", "2026-12-28", "145.234.9876", "@types/node@24.1.2", "git@github.com:a/b"]) assert.deepEqual(findPrivate(text), [], text);
  assert.deepEqual(findPrivate(`(954) 234${dash}9876 jo${at}school.edu`, { ok: ["9542349876", `jo${at}school.edu`] }), []);
});

test("words on the private list are found whole, across a line break, in any case", () => {
  const words = ["Pat Example", "K-42"];
  assert.deepEqual(findPrivate("ask pat\n  EXAMPLE about it", { words }), ["something on the private list"]);
  assert.deepEqual(findPrivate("docket k-42.", { words }), ["something on the private list"]);
  assert.deepEqual(findPrivate("patexample k-420", { words }), []);
});

test("only the lines a diff adds are read", () => {
  assert.deepEqual(addedLines("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1,2 @@\n-old\n+new\n+more\n--- a/y\n+++ /dev/null\n-gone"), { x: ["new", "more"] });
});

test("a command that posts is read with its files; others aren't", () => {
  const read = (file) => (file === "/tmp/b.md" ? "from the file" : assert.fail(file));
  assert.match(postedText("gh issue create --title x --body-file /tmp/b.md", read), /from the file/);
  assert.match(postedText("cd x && git commit -m 'hello'", read), /hello/);
  assert.match(postedText("gh api x -F body=hi", read), /body=hi/);
  assert.equal(postedText("ls -la && git status", read), null);
});

test("a photo with a place in it is found", () => {
  const exif = (tag) => {
    const block = Buffer.alloc(32);
    block.write("Exif\0\0II*\0", 0, "latin1"), block.writeUInt32LE(8, 10), block.writeUInt16LE(1, 14), block.writeUInt16LE(tag, 16);
    return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), block]);
  };
  assert.equal(hasPlace(exif(0x8825)), true);
  assert.equal(hasPlace(exif(0x0112)), false);
  assert.equal(hasPlace(Buffer.from("no photo data")), false);
});

test("a new photo waits until someone has looked at it, and a changed one waits again", () => {
  const photo = Buffer.from("a made-up photo"), changed = Buffer.from("a made-up photo.");
  const ok = [`photo ${photoCode(photo)}`];
  assert.match(photoProblems(photo)[0], /a new photo to look at first/);
  assert.deepEqual(photoProblems(photo, ok), []);
  assert.equal(photoProblems(changed, ok).length, 1);
});
