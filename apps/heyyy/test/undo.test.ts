import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditBox } from "../src/change.ts";
import { undoChange } from "../src/undo.ts";

const repos = {
  get: async () => ({ info: async () => ({ remote: "https://acct.artifacts.cloudflare.net/git/sites/potato.git" }), createToken: async () => ({ plaintext: "t?expires=1" }) }),
};

// A Sandbox that remembers what ran. `revert` and `staged` are the exit codes of `git revert` and `git diff --cached`.
function box(options: { revert?: number; staged?: number; commit?: number; pushFails?: boolean } = {}) {
  const ran: string[] = [];
  const clones: boolean[] = [];
  const pushes: string[] = [];
  const edit: EditBox = {
    clone: async (_remote, _password, _dir, full) => void clones.push(full === true),
    run: async (argv) => {
      ran.push(argv.filter((arg) => !arg.startsWith("user.")).join(" "));
      if (argv.includes("revert") && argv.includes("--no-commit")) return { exitCode: options.revert ?? 0, stdout: "", stderr: "CONFLICT" };
      if (argv.includes("diff")) return { exitCode: options.staged ?? 1, stdout: "", stderr: "" };
      if (argv.includes("commit")) return { exitCode: options.commit ?? 0, stdout: "", stderr: "" };
      return { exitCode: 0, stdout: "", stderr: "" };
    },
    list: async () => [],
    read: async () => {
      throw new Error("unused");
    },
    write: async () => {},
    push: async (remote) => {
      if (options.pushFails) throw new Error("push failed");
      pushes.push(remote);
    },
  };
  return { edit, ran, clones, pushes };
}

test("undo reverts the change as a new commit and pushes it, from a full clone", async () => {
  const { edit, ran, clones, pushes } = box();
  assert.deepEqual(await undoChange(repos, edit, "potato", "abc1234def", "Add an About page"), { ok: true });
  assert.deepEqual(clones, [true]);
  assert.ok(ran.some((line) => line.endsWith("revert --no-commit abc1234def")));
  assert.ok(ran.some((line) => line.includes("commit --quiet -m revert: add an About page -m Undid abc1234")));
  assert.equal(pushes.length, 1);
});

test("a change later ones build on is a conflict: aborted, nothing committed or pushed", async () => {
  const { edit, ran, pushes } = box({ revert: 1 });
  assert.deepEqual(await undoChange(repos, edit, "potato", "abc1234def", "Add an About page"), { ok: false, kind: "conflict" });
  assert.ok(ran.some((line) => line.endsWith("revert --abort")));
  assert.ok(!ran.some((line) => line.includes("commit --quiet")));
  assert.equal(pushes.length, 0);
});

test("a change whose effect is already gone saves nothing and counts as undone", async () => {
  const { edit, pushes } = box({ staged: 0 });
  assert.deepEqual(await undoChange(repos, edit, "potato", "abc1234def", "x"), { ok: true });
  assert.equal(pushes.length, 0);
});

test("a failed commit or push is an error, and a sha that isn't one never reaches git", async () => {
  assert.deepEqual(await undoChange(repos, box({ commit: 1 }).edit, "potato", "abc1234def", "x"), { ok: false, kind: "error" });
  assert.deepEqual(await undoChange(repos, box({ pushFails: true }).edit, "potato", "abc1234def", "x"), { ok: false, kind: "error" });
  const { edit, ran } = box();
  assert.deepEqual(await undoChange(repos, edit, "potato", "--upload-pack=x", "x"), { ok: false, kind: "error" });
  assert.deepEqual(ran, []);
});
