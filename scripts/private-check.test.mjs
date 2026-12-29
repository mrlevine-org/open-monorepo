import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addedLines, askCloudflare, batches, findPrivate, hasPlace, photoCode, photoProblems, postedText, pushedRefs, skipsChecks } from "./private-check.mjs";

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

test("Claude can't skip the checks", () => {
  for (const command of ["git commit --no-verify -m x", "git push --no-verify", "cd x && git -C y push origin a --no-verify", "git -c core.hooksPath=/dev/null commit -m x"]) assert.match(skipsChecks(command, ".githooks") ?? "", /skips the checks/, command);
  assert.match(skipsChecks("git push -u origin x", ""), /npm install/);
  for (const command of ["git push -u origin x", "git commit -m x", "ls --no-verify", "git status"]) assert.equal(skipsChecks(command, ".githooks"), null, command);
});

test("a deleted branch has nothing to check", () => {
  assert.deepEqual(pushedRefs(`refs/heads/a ${"1".repeat(40)} refs/heads/b ${"0".repeat(40)}\n(delete) ${"0".repeat(40)} refs/heads/c ${"2".repeat(40)}\n`), [{ sha: "1".repeat(40), name: "refs/heads/b" }]);
});

test("a push is stopped by something private in any commit, even one a later commit takes out", () => {
  const dir = mkdtempSync(join(tmpdir(), "push-")), work = join(dir, "work");
  // A git hook sets GIT_DIR and more, which would point these at this repo instead.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))), PRIVATE_WORDS: "Pat Example" };
  const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { env, encoding: "utf8", stdio: "pipe" });
  try {
    execFileSync("git", ["init", "-q", "--bare", join(dir, "there.git")], { env });
    execFileSync("git", ["init", "-q", "-b", "main", work], { env });
    mkdirSync(join(work, "scripts"));
    cpSync(join(import.meta.dirname, "private-check.mjs"), join(work, "scripts/private-check.mjs"));
    cpSync(join(import.meta.dirname, "../.githooks/pre-push"), join(work, "hooks/pre-push"));
    git("config", "core.hooksPath", "hooks"), git("remote", "add", "origin", join(dir, "there.git"));
    const push = (text, message, branch = "main") => {
      writeFileSync(join(work, "note.txt"), text), git("add", "."), git("commit", "-qm", message);
      return spawnSync("git", ["-C", work, "push", "-q", "origin", `HEAD:refs/heads/${branch}`], { env, encoding: "utf8" });
    };
    assert.equal(push("hello", "first").status, 0);
    assert.match(push("ask Pat Example", "second").stderr, /note\.txt: something on the private list/);
    const later = push("hello again", "third");
    assert.notEqual(later.status, 0);
    assert.doesNotMatch(later.stderr, /Pat Example/);
    git("reset", "-q", "--soft", "origin/main");
    assert.equal(push("all clean", "fourth").status, 0);
    assert.match(push("still clean", "ask pat example").stderr, /The message of commit/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("long text is cut into pieces that overlap, in requests that aren't too big", () => {
  const word = "Pat Example", long = "x".repeat(999_995) + word + "y".repeat(3_000_000);
  const cut = batches([{ where: "a", text: long }, { where: "b", text: "" }]);
  assert.ok(cut.length > 1);
  assert.ok(cut.every((batch) => batch.reduce((sum, piece) => sum + piece.text.length, 0) <= 3_000_000));
  assert.ok(cut.flat().some((piece) => piece.text.includes(word)));
  assert.ok(cut.flat().some((piece) => piece.where === "b"));
});

test("Cloudflare says where, and no answer is never fine", async () => {
  const answers = (status, body) => async (url, { headers, body: sent }) => {
    assert.equal(url, "https://www.mrlevine.com/api/private-check");
    assert.equal(headers.authorization, "Bearer made-up");
    assert.deepEqual(JSON.parse(sent), { texts: ["one", "two"] });
    return new Response(body, { status });
  };
  const texts = [{ where: "a.md", text: "one" }, { where: "b.md", text: "two" }];
  assert.deepEqual(await askCloudflare(texts, "made-up", answers(200, '{"stop":[1]}')), ["b.md"]);
  assert.deepEqual(await askCloudflare(texts, "made-up", answers(200, '{"stop":[]}')), []);
  await assert.rejects(askCloudflare(texts, "made-up", answers(403, '{"error":"Only Mr. Levine can ask."}')), /Only Mr. Levine/);
  await assert.rejects(askCloudflare(texts, "made-up", answers(200, "<html>")), /answered 200/);
  await assert.rejects(askCloudflare(texts, ""), /gh auth login/);
});
