// Undo (#133, ADR 0013): reverts one change as a new commit, so history keeps both. Nothing is rewritten.
import type { SiteRepos } from "./build.ts";
import type { EditBox } from "./change.ts";
import { gitPassword } from "./sites.ts";

const SOURCE = "/workspace/site";
const TOKEN_TTL_SECONDS = 300;
const MAX_SUBJECT = 72;

export type UndoResult = { ok: true } | { ok: false; kind: "conflict" | "error" };

// `commit` is the change's commit; `line` is how the owner reads it ("Add an About page"). A later change that
// edited the same lines can't be reverted by itself: that's a conflict, and nothing is saved.
export async function undoChange(repos: SiteRepos, box: EditBox, name: string, commit: string, line: string): Promise<UndoResult> {
  // The sha comes from our own database, but it goes to git as an argument, so it's checked anyway.
  if (!/^[0-9a-f]{7,40}$/.test(commit)) return { ok: false, kind: "error" };
  const repo = await repos.get(name);
  const { remote } = await repo.info();
  const { plaintext } = await repo.createToken("write", TOKEN_TTL_SECONDS);
  const password = gitPassword(plaintext);

  await box.run(["rm", "-rf", SOURCE], "/workspace");
  try {
    // The whole history, because the commit being undone is rarely the latest.
    await box.clone(remote, password, SOURCE, true);
  } catch (error) {
    console.error("Undo couldn't fetch", name, error);
    return { ok: false, kind: "error" };
  }
  const git = (...args: string[]): [string, ...string[]] => ["git", "-c", "user.name=heyyy", "-c", "user.email=sites@heyyy.website", ...args];

  const reverted = await box.run(git("revert", "--no-commit", commit), SOURCE);
  if (reverted.exitCode !== 0) {
    console.error("Undo conflict", name, commit, reverted.stderr);
    await box.run(git("revert", "--abort"), SOURCE);
    return { ok: false, kind: "conflict" };
  }
  // Exit 0 means nothing is staged: the change's effect is already gone, so there's nothing to save.
  const staged = await box.run(["git", "diff", "--cached", "--quiet"], SOURCE);
  if (staged.exitCode === 0) return { ok: true };

  const message = `revert: ${line.charAt(0).toLowerCase()}${line.slice(1)}`.slice(0, MAX_SUBJECT);
  const committed = await box.run(git("commit", "--quiet", "-m", message, "-m", `Undid ${commit.slice(0, 7)}`), SOURCE);
  if (committed.exitCode !== 0) {
    console.error("Undo commit failed", name, committed.stderr);
    return { ok: false, kind: "error" };
  }
  try {
    await box.push(remote, password, SOURCE);
  } catch (error) {
    console.error("Undo push failed", name, error);
    return { ok: false, kind: "error" };
  }
  return { ok: true };
}
