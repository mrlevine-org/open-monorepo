import assert from "node:assert/strict";
import { test } from "node:test";
import type { SiteRepos } from "../src/build.ts";
import { commitSubject, makeChange, safePath, type Brain, type EditBox, type ToolCall } from "../src/change.ts";

function fakeRepos() {
  const tokens: string[] = [];
  const repos: SiteRepos = {
    async get(name) {
      return {
        info: async () => ({ remote: `https://acct.artifacts.cloudflare.net/git/sites/${name}.git` }),
        createToken: async (scope) => {
          tokens.push(scope);
          return { plaintext: "art_v1_secret?expires=1" };
        },
      };
    },
  };
  return { repos, tokens };
}

// A Sandbox with a few files in memory; remembers what was written, run and pushed.
const PASS = JSON.stringify({ pages: 1, checked: 1, violations: [] });

// `checks` are the checker's answers in order (default: every page passes); "crash" makes it fail to run.
function fakeBox(options: { pushFails?: boolean; commitFails?: boolean; hugoFails?: boolean; checks?: string[]; briefStaged?: boolean } = {}) {
  const files = new Map<string, string>([
    ["/workspace/site/content/_index.md", "---\ntitle: Potato\n---\nWelcome!\n"],
    ["/workspace/site/hugo.toml", 'title = "Potato"\n'],
    ["/workspace/site/go.mod", "module x\n"],
  ]);
  const ran: string[] = [];
  const pushes: { remote: string; password: string; dir: string }[] = [];
  const box: EditBox = {
    async clone() {},
    async run(argv) {
      ran.push(argv.join(" "));
      if (argv[0] === "hugo" && options.hugoFails) return { exitCode: 1, stdout: "", stderr: "ERROR template: bad" };
      if (argv[0] === "node") {
        const answer = options.checks?.shift() ?? PASS;
        return answer === "crash" ? { exitCode: 1, stdout: "", stderr: "browser crashed" } : { exitCode: 0, stdout: answer, stderr: "" };
      }
      if (argv[0] === "cat") {
        const text = files.get(argv[1]);
        return text === undefined ? { exitCode: 1, stdout: "", stderr: "No such file" } : { exitCode: 0, stdout: text, stderr: "" };
      }
      // Files in the fake Sandbox: a path is there if it, or something under it, is.
      const under = (path: string) => [...files.keys()].filter((key) => key === path || key.startsWith(`${path}/`));
      if (argv[0] === "test") return { exitCode: under(argv[2]).length ? 0 : 1, stdout: "", stderr: "" };
      // The clean-up before each clone stays a no-op here: this Sandbox's files are the "clone".
      if (argv[0] === "rm" && argv[2].startsWith("/workspace/site/")) {
        for (const key of under(argv[2])) files.delete(key);
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (argv[0] === "mv") {
        for (const key of under(argv[1])) {
          files.set(argv[2] + key.slice(argv[1].length), files.get(key)!);
          files.delete(key);
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (argv[0] === "git" && argv.includes("commit") && options.commitFails) return { exitCode: 1, stdout: "", stderr: "nope" };
      if (argv[0] === "git" && argv.includes("diff")) return { exitCode: options.briefStaged ? 1 : 0, stdout: "", stderr: "" };
      return { exitCode: 0, stdout: argv.includes("rev-parse") ? "abc1234\n" : "", stderr: "" };
    },
    async list(dir) {
      return [...files.keys()].filter((path) => path.startsWith(`${dir}/`) || dir.endsWith("/")).map((path) => ({ path: path.slice("/workspace/site/".length), size: 1 }));
    },
    async read() {
      throw new Error("unused");
    },
    async write(path, contents) {
      files.set(path, contents);
    },
    async push(remote, password, dir) {
      if (options.pushFails) throw new Error("push failed");
      pushes.push({ remote, password, dir });
    },
  };
  return { box, files, ran, pushes };
}

let nextId = 0;
function call(name: string, args: Record<string, unknown>): ToolCall {
  return { id: `c${nextId++}`, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

// A model that answers from a script, and remembers what it was shown.
function scripted(...turns: ({ content?: string; calls: ToolCall[] } | Error)[]) {
  const seen: unknown[][] = [];
  const brain: Brain = {
    async next(messages) {
      seen.push(JSON.parse(JSON.stringify(messages)));
      const turn = turns.shift();
      if (!turn) throw new Error("script ran out");
      if (turn instanceof Error) throw turn;
      return { content: turn.content ?? null, tool_calls: turn.calls };
    },
  };
  return { brain, seen };
}

test("a request becomes one commit, pushed with a write token", async () => {
  const { repos, tokens } = fakeRepos();
  const { box, files, ran, pushes } = fakeBox();
  const { brain, seen } = scripted(
    { calls: [call("read_file", { path: "content/_index.md" })] },
    { calls: [call("write_file", { path: "content/_index.md", contents: "---\ntitle: Hello\n---\nWelcome!\n" })] },
    { calls: [call("done", { summary: "Changed the home page title to Hello.", commit: "feat: change the home page title to hello" })] },
  );
  const result = await makeChange(repos, box, brain, "potato", "Change the title to Hello");
  assert.deepEqual(result, { ok: true, name: "potato", summary: "Changed the home page title to Hello.", commit: "abc1234", subject: "feat: change the home page title to hello", files: ["content/_index.md"], ideas: null });
  assert.deepEqual(tokens, ["write"]);
  assert.match(files.get("/workspace/site/content/_index.md")!, /title: Hello/);
  assert.ok(ran.some((line) => line.endsWith(`commit --quiet -m feat: change the home page title to hello -m Asked: "Change the title to Hello"`)));
  assert.deepEqual(pushes, [{ remote: "https://acct.artifacts.cloudflare.net/git/sites/potato.git", password: "art_v1_secret", dir: "/workspace/site" }]);
  // The model saw the file it asked to read.
  assert.match(JSON.stringify(seen[1]), /Welcome!/);
});

test("the AI is shown the site's brief on every request, and a brief-only request is one docs commit", async () => {
  const { repos } = fakeRepos();
  const { box, files, ran } = fakeBox({ briefStaged: true });
  files.set("/workspace/site/AGENTS.md", "# Potato\n\n## Rules\n- Never show prices.\n");
  const { brain, seen } = scripted(
    { calls: [call("write_file", { path: "AGENTS.md", contents: "# Potato\n\n## Rules\n- Never show prices.\n- Call it the shop.\n" })] },
    { calls: [call("done", { summary: "Noted.", commit: "feat: call the site the shop" })] },
  );
  const result = await makeChange(repos, box, brain, "potato", "From now on call it the shop");
  assert.equal(result.ok, true);
  assert.match(JSON.stringify(seen[0]), /Never show prices/);
  assert.deepEqual((result as { files: string[] }).files, ["AGENTS.md"]);
  const commits = ran.filter((line) => line.includes(" commit "));
  assert.equal(commits.length, 1);
  assert.match(commits[0], /commit --quiet -m docs: call the site the shop -m/);
});

test("a site with no brief yet still works", async () => {
  const { repos } = fakeRepos();
  const { box } = fakeBox();
  const { brain, seen } = scripted({ calls: [call("cannot_do", { reason: "no." })] });
  await makeChange(repos, box, brain, "potato", "Anything");
  assert.doesNotMatch(JSON.stringify(seen[0]), /AGENTS\.md\):/);
});

test("a tool that fails tells the AI and the request carries on, instead of crashing", async () => {
  const { repos } = fakeRepos();
  const { box } = fakeBox();
  // Like the Sandbox asked to list a folder that isn't there yet.
  box.list = async () => {
    throw new Error("ENOENT: no such directory");
  };
  const { brain, seen } = scripted(
    { calls: [call("list_files", { dir: "content" })] },
    { calls: [call("write_file", { path: "content/_index.md", contents: "Hi" })] },
    { calls: [call("done", { summary: "Wrote the home page.", commit: "feat: write the home page" })] },
  );
  const result = await makeChange(repos, box, brain, "potato", "Write a home page");
  assert.equal(result.ok, true);
  assert.match(JSON.stringify(seen[1]), /That folder doesn't exist yet\./);
});

test("when the AI can't answer, it's a miss: nothing is committed or pushed", async () => {
  const { repos } = fakeRepos();
  const { box, ran, pushes } = fakeBox();
  const { brain } = scripted({ calls: [call("cannot_do", { reason: "heyyy can't take payments yet." })] });
  const result = await makeChange(repos, box, brain, "potato", "Add a shop with a checkout");
  assert.deepEqual(result, { ok: false, name: "potato", kind: "miss", reason: "heyyy can't take payments yet." });
  assert.equal(pushes.length, 0);
  assert.ok(!ran.some((line) => line.includes("commit")));
});

test("done without changing a file is a miss, not an empty commit", async () => {
  const { repos } = fakeRepos();
  const { box, pushes } = fakeBox();
  const { brain } = scripted({ calls: [call("done", { summary: "The title is already Potato." })] });
  const result = await makeChange(repos, box, brain, "potato", "Call it Potato");
  assert.equal(result.ok, false);
  assert.equal(pushes.length, 0);
});

test("paths outside what heyyy may change are refused, and the model is told why", async () => {
  const { repos } = fakeRepos();
  const { box, files, pushes } = fakeBox();
  const { brain, seen } = scripted(
    { calls: [call("write_file", { path: "go.mod", contents: "evil" }), call("write_file", { path: "../../etc/passwd", contents: "x" }), call("write_file", { path: "_vendor/theme/a.html", contents: "x" })] },
    { calls: [call("cannot_do", { reason: "heyyy can't do that." })] },
  );
  await makeChange(repos, box, brain, "potato", "Edit the module file");
  assert.equal(files.get("/workspace/site/go.mod"), "module x\n");
  assert.equal(pushes.length, 0);
  const answers = JSON.stringify(seen[1]);
  assert.match(answers, /go\.mod can't be changed/);
  assert.match(answers, /isn't inside the site/);
  assert.match(answers, /_vendor can't be changed/);
});

test("safePath allows site files and nothing else", () => {
  assert.deepEqual(safePath("content/about.md"), { path: "content/about.md" });
  assert.deepEqual(safePath("./hugo.toml"), { path: "hugo.toml" });
  for (const bad of ["", "/etc/passwd", "a/../b", ".git/config", "_vendor/x", "go.sum", "a//b", 5]) {
    assert.ok("error" in safePath(bad), String(bad));
  }
});

test("safePath keeps the AI to what a site's pages are made of, not a ported site's own Worker or deploy files (#203)", () => {
  for (const ok of ["content/a/b.md", "layouts/partials/x.html", "assets/css/extended/y.css", "static/logo.svg", "data/menu.json", "i18n/en.yaml", "archetypes/default.md", "hugo.yaml", "hugo.toml", "AGENTS.md", "CLAUDE.md", "content"]) {
    assert.deepEqual(safePath(ok), { path: ok }, ok);
  }
  for (const bad of ["worker/index.ts", "wrangler.jsonc", "package.json", "package-lock.json", ".claude/settings.json", ".github/workflows/x.yml", "node_modules/x/y.js", "public/index.html", "README.md", "content2/x.md", "Content/x.md"]) {
    const result = safePath(bad);
    assert.ok("error" in result, bad);
    assert.match((result as { error: string }).error, /isn't part of the site's pages/);
  }
});

test("listing the site shows only the files the AI may use", async () => {
  const { repos } = fakeRepos();
  const { box } = fakeBox();
  const listing = box.list;
  box.list = async (dir) => (dir.endsWith("/site/") || dir.endsWith("/site") ? ["content/_index.md", "worker/index.ts", "wrangler.jsonc", "hugo.toml", "package.json", "_vendor/x.go", ".git/HEAD"].map((path) => ({ path, size: 1 })) : listing(dir));
  const { brain, seen } = scripted({ calls: [call("list_files", {})] }, { calls: [call("cannot_do", { reason: "Just looking." })] });
  await makeChange(repos, box, brain, "potato", "Look around");
  const answer = (seen[1].at(-1) as { content: string }).content;
  // The theme is only pointed to (#206); the Worker, deploy and package files aren't there at all.
  assert.equal(answer, "content/_index.md\nhugo.toml\n_vendor/ (the theme's files: list it to look inside; you can read them but not change them)");
});

test("a model that never finishes stops after a few turns, with nothing pushed", async () => {
  const { repos } = fakeRepos();
  const { box, pushes } = fakeBox();
  const { brain, seen } = scripted(...Array.from({ length: 16 }, () => ({ calls: [call("list_files", {})] })));
  const result = await makeChange(repos, box, brain, "potato", "Do everything");
  assert.deepEqual(result, { ok: false, name: "potato", kind: "error", reason: "heyyy couldn't finish this request. Try asking for a smaller change." });
  assert.equal(seen.length, 16);
  assert.equal(pushes.length, 0);
});

test("a reply with no tool call is nudged to use one", async () => {
  const { repos } = fakeRepos();
  const { box } = fakeBox();
  const { brain, seen } = scripted({ content: "Sure!", calls: [] }, { calls: [call("cannot_do", { reason: "Not sure what to change." })] });
  const result = await makeChange(repos, box, brain, "potato", "hmm");
  assert.equal(result.ok, false);
  assert.match(JSON.stringify(seen[1]), /Use a tool/);
});

test("an AI outage is an error the owner can retry, not a miss", async () => {
  const { repos } = fakeRepos();
  const { box } = fakeBox();
  const { brain } = scripted(new Error("503"));
  const result = await makeChange(repos, box, brain, "potato", "Change it");
  assert.deepEqual(result, { ok: false, name: "potato", kind: "error", reason: "heyyy's AI isn't answering just now. Please try again in a minute." });
});

test("if the push fails, the owner is told nothing changed", async () => {
  const { repos } = fakeRepos();
  const { box } = fakeBox({ pushFails: true });
  const { brain } = scripted({ calls: [call("write_file", { path: "hugo.toml", contents: 'title = "Hi"\n' })] }, { calls: [call("done", { summary: "Renamed." })] });
  const result = await makeChange(repos, box, brain, "potato", "Rename it");
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.reason, /Nothing changed/);
});

test("a long request keeps a short subject, with the owner's words whole in the body", async () => {
  const { repos } = fakeRepos();
  const { box, ran } = fakeBox();
  const { brain } = scripted({ calls: [call("write_file", { path: "hugo.toml", contents: "x" })] }, { calls: [call("done", { summary: "Changed the settings." })] });
  const request = `change ${"a".repeat(500)}`;
  await makeChange(repos, box, brain, "potato", request);
  const commit = ran.find((line) => line.includes(" commit "))!;
  assert.ok(commit.includes(`-m feat: changed the settings -m Asked: "${request}"`));
});

test("commit subjects follow the monorepo's format, or are built from the summary", () => {
  assert.equal(commitSubject("fix: make the welcome text darker", "x"), "fix: make the welcome text darker");
  assert.equal(commitSubject("Style: Make the header coral.", "x"), "style: make the header coral");
  // Unknown type, missing, or too long: built from the summary.
  assert.equal(commitSubject("docs: add hours", "Added your opening hours."), "feat: added your opening hours");
  assert.equal(commitSubject(undefined, "Added your opening hours."), "feat: added your opening hours");
  assert.equal(commitSubject(`feat: ${"a ".repeat(40)}`, "Added hours."), "feat: added hours");
  assert.equal(commitSubject(undefined, ""), "feat: change the site");
  const long = commitSubject(undefined, "Added a long welcome paragraph that talks about the bakery and its history in town");
  assert.ok(long.length <= 72 && !long.endsWith(" "), long);
  assert.ok(commitSubject(undefined, "x".repeat(100)).length <= 72);
});

const contrast = JSON.stringify({
  pages: 1,
  checked: 1,
  violations: [{ page: "/", rule: "color-contrast", impact: "serious", help: "Elements must meet minimum color contrast ratio thresholds", nodes: 1, example: "p.faint", summary: "Fix any of the following:\n  Element has insufficient color contrast of 1.6" }],
});
const write = (contents: string) => call("write_file", { path: "content/_index.md", contents });

test("a change that fails the check goes back to the AI with the problems, and commits once fixed", async () => {
  const { repos } = fakeRepos();
  const { box, ran, pushes } = fakeBox({ checks: [contrast] });
  const { brain, seen } = scripted(
    { calls: [write("<p class=faint>Hi</p>")] },
    { calls: [call("done", { summary: "Made the text light grey." })] },
    { calls: [write("<p>Hi</p>")] },
    { calls: [call("done", { summary: "Made the text darker grey, so everyone can read it." })] },
  );
  const result = await makeChange(repos, box, brain, "potato", "Make the text light grey");
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.summary, "Made the text darker grey, so everyone can read it.");
  assert.equal(pushes.length, 1);
  // The AI saw exactly what failed, in words it can act on.
  const feedback = JSON.stringify(seen[2]);
  assert.match(feedback, /Not done: these pages fail WCAG 2\.1 AA/);
  assert.match(feedback, /color-contrast/);
  assert.match(feedback, /contrast of 1\.6/);
  // Built and checked twice; committed only after the second, passing check.
  assert.equal(ran.filter((line) => line.startsWith("hugo")).length, 2);
  assert.ok(ran.findIndex((line) => line.includes(" commit ")) > ran.lastIndexOf(ran.filter((line) => line.startsWith("node")).pop()!));
});

test("after three failing checks nothing is saved, and the owner is told plainly", async () => {
  const { repos } = fakeRepos();
  const { box, ran, pushes } = fakeBox({ checks: [contrast, contrast, contrast] });
  const { brain } = scripted(
    ...Array.from({ length: 3 }, () => [{ calls: [write("<p class=faint>Hi</p>")] }, { calls: [call("done", { summary: "Grey." })] }]).flat(),
  );
  const result = await makeChange(repos, box, brain, "potato", "Make the text light grey");
  assert.deepEqual(result, { ok: false, name: "potato", kind: "miss", reason: "heyyy couldn't make that change in a way everyone can use, so nothing was saved." });
  assert.equal(pushes.length, 0);
  assert.ok(!ran.some((line) => line.includes(" commit ")));
});

test("if the checker can't run, nothing is saved and the owner can try again", async () => {
  const { repos } = fakeRepos();
  const { box, pushes } = fakeBox({ checks: ["crash"] });
  const { brain } = scripted({ calls: [write("Hello")] }, { calls: [call("done", { summary: "Said hello." })] });
  const result = await makeChange(repos, box, brain, "potato", "Say hello");
  assert.deepEqual(result, { ok: false, name: "potato", kind: "error", reason: "heyyy couldn't check your change for accessibility just now, so nothing was saved. Please try again in a few minutes." });
  assert.equal(pushes.length, 0);
});

test("if Hugo can't build the change, the AI gets the error to fix", async () => {
  const { repos } = fakeRepos();
  const { box, pushes } = fakeBox({ hugoFails: true });
  const { brain, seen } = scripted({ calls: [write("{{ broken")] }, { calls: [call("done", { summary: "Changed." })] }, { calls: [call("cannot_do", { reason: "heyyy can't do that yet." })] });
  await makeChange(repos, box, brain, "potato", "Break it");
  assert.match(JSON.stringify(seen[2]), /Hugo couldn't build the site after your change[\s\S]*template: bad/);
  assert.equal(pushes.length, 0);
});

test("tool calls after a failed done are answered, so the conversation stays valid", async () => {
  const { repos } = fakeRepos();
  const { box } = fakeBox({ checks: [contrast] });
  const { brain, seen } = scripted(
    { calls: [write("x")] },
    { calls: [call("done", { summary: "Done." }), call("list_files", {})] },
    { calls: [call("cannot_do", { reason: "Can't." })] },
  );
  await makeChange(repos, box, brain, "potato", "Do it");
  const last = seen[2] as { role: string; tool_call_id?: string; content?: string }[];
  const answers = last.filter((m) => m.role === "tool").slice(-2);
  assert.equal(answers.length, 2);
  assert.match(answers[1].content ?? "", /Not run/);
});

test("a change and its brief update are two commits, the change first, and the change's is the one recorded", async () => {
  const { repos } = fakeRepos();
  const { box, files, ran } = fakeBox({ briefStaged: true });
  files.set("/workspace/site/AGENTS.md", "# Potato\n\n## Ideas\n\n(none)\n");
  const ideas = [{ label: "Add a menu", description: "", recommended: true }, { label: "Add hours", description: "", recommended: false }];
  const { brain } = scripted(
    { calls: [call("write_file", { path: "content/_index.md", contents: "Hi" })] },
    { calls: [call("done", { summary: "Said hi.", commit: "feat: say hi", ideas })] },
  );
  const result = await makeChange(repos, box, brain, "potato", "Say hi");
  assert.equal(result.ok, true);
  const steps = ran.filter((line) => line.startsWith("git add") || line.includes(" commit ") || line.includes("rev-parse"));
  assert.deepEqual(
    steps.map((line) => line.replace(/ -m Asked: .*/, "").replace("git -c user.name=heyyy -c user.email=sites@heyyy.website ", "git ")),
    [
      "git add -A -- content/_index.md",
      "git commit --quiet -m feat: say hi",
      "git rev-parse HEAD",
      "git add -A -- AGENTS.md",
      "git commit --quiet -m docs: refresh the site's next ideas",
    ],
  );
  assert.equal((result as { commit: string }).commit, "abc1234");
  assert.match(files.get("/workspace/site/AGENTS.md")!, /## Ideas\n\n- Add a menu\n- Add hours\n/);
});

test("ideas that didn't change the brief make no docs commit", async () => {
  const { repos } = fakeRepos();
  const { box, files, ran } = fakeBox();
  files.set("/workspace/site/AGENTS.md", "# Potato\n");
  const { brain } = scripted(
    { calls: [call("write_file", { path: "content/_index.md", contents: "Hi" })] },
    { calls: [call("done", { summary: "Said hi.", commit: "feat: say hi", ideas: [{ label: "A" }, { label: "B" }] })] },
  );
  await makeChange(repos, box, brain, "potato", "Say hi");
  assert.equal(ran.filter((line) => line.includes(" commit ")).length, 1);
});

test("deleting a page takes its folder too, in one commit, with no confirm (#204)", async () => {
  const { repos } = fakeRepos();
  const { box, files, ran } = fakeBox();
  files.set("/workspace/site/content/old/index.md", "# Old\n");
  files.set("/workspace/site/content/old/photo.jpg", "x");
  const { brain } = scripted(
    { calls: [call("delete_file", { path: "content/old" })] },
    { calls: [call("done", { summary: "Removed the old page.", commit: "feat: remove the old page" })] },
  );
  const result = await makeChange(repos, box, brain, "potato", "Remove the old page");
  assert.equal(result.ok, true);
  assert.deepEqual((result as { files: string[] }).files, ["content/old"]);
  assert.ok(![...files.keys()].some((key) => key.includes("content/old")));
  assert.ok(ran.includes("git add -A -- content/old"));
});

test("renaming a page moves it, and both paths are in the commit", async () => {
  const { repos } = fakeRepos();
  const { box, files, ran } = fakeBox();
  files.set("/workspace/site/content/about-us.md", "# About\n");
  const { brain } = scripted(
    { calls: [call("rename_file", { from: "content/about-us.md", to: "content/team/about.md" })] },
    { calls: [call("done", { summary: "Moved the About page.", commit: "feat: move the about page" })] },
  );
  const result = await makeChange(repos, box, brain, "potato", "Move About into team");
  assert.equal(result.ok, true);
  assert.equal(files.get("/workspace/site/content/team/about.md"), "# About\n");
  assert.ok(!files.has("/workspace/site/content/about-us.md"));
  assert.ok(ran.includes("git add -A -- content/about-us.md content/team/about.md"));
});

test("delete and rename keep to the same paths as writing, and to what's there", async () => {
  const { repos } = fakeRepos();
  const { box, files } = fakeBox();
  files.set("/workspace/site/content/a.md", "a");
  files.set("/workspace/site/content/b.md", "b");
  const { brain, seen } = scripted(
    {
      calls: [
        call("delete_file", { path: "worker/index.ts" }),
        call("delete_file", { path: "content" }),
        call("delete_file", { path: "hugo.toml" }),
        call("delete_file", { path: "content/nope.md" }),
        call("rename_file", { from: "content/a.md", to: "content/b.md" }),
        call("rename_file", { from: "content/a.md", to: "wrangler.jsonc" }),
        call("rename_file", { from: "content", to: "content/inner" }),
      ],
    },
    { calls: [call("cannot_do", { reason: "Just checking." })] },
  );
  await makeChange(repos, box, brain, "potato", "Try things");
  const answers = (seen[1] as { role: string; content: string }[]).filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(answers[0], /isn't part of the site's pages/);
  assert.match(answers[1], /content can't be deleted or moved, but the files inside it can/);
  assert.match(answers[2], /hugo\.toml can't be deleted or moved/);
  assert.equal(answers[3], "No such file or folder.");
  assert.equal(answers[4], "Something is already there.");
  assert.match(answers[5], /isn't part of the site's pages/);
  assert.match(answers[6], /content can't be deleted or moved/);
  assert.ok(files.has("/workspace/site/content/a.md") && files.has("/workspace/site/content/b.md"));
});

test("edit_file swaps one exact piece of text and leaves the rest alone (#205)", async () => {
  const { repos } = fakeRepos();
  const { box, files } = fakeBox();
  files.set("/workspace/site/content/about.md", "We recieve orders.\nCall us for $& prices.\n");
  const { brain } = scripted(
    { calls: [call("edit_file", { path: "content/about.md", find: "recieve", replace: "receive" }), call("edit_file", { path: "content/about.md", find: "for $& prices", replace: "for $1 prices" })] },
    { calls: [call("done", { summary: "Fixed a typo.", commit: "fix: correct a typo on the about page" })] },
  );
  const result = await makeChange(repos, box, brain, "potato", "Fix the typo");
  assert.equal(result.ok, true);
  assert.equal(files.get("/workspace/site/content/about.md"), "We receive orders.\nCall us for $1 prices.\n");
  assert.deepEqual((result as { files: string[] }).files, ["content/about.md"]);
});

test("edit_file says why when the text isn't found, matches twice, or the path isn't allowed", async () => {
  const { repos } = fakeRepos();
  const { box, files } = fakeBox();
  files.set("/workspace/site/content/a.md", "cat and cat\n");
  const { brain, seen } = scripted(
    {
      calls: [
        call("edit_file", { path: "content/a.md", find: "dog", replace: "x" }),
        call("edit_file", { path: "content/a.md", find: "cat", replace: "x" }),
        call("edit_file", { path: "content/missing.md", find: "a", replace: "b" }),
        call("edit_file", { path: "worker/index.ts", find: "a", replace: "b" }),
        call("edit_file", { path: "content/a.md", find: "", replace: "b" }),
        call("edit_file", { path: "content/a.md", find: "cat" }),
      ],
    },
    { calls: [call("cannot_do", { reason: "Just checking." })] },
  );
  await makeChange(repos, box, brain, "potato", "Try");
  const answers = (seen[1] as { role: string; content: string }[]).filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(answers[0], /isn't in the file/);
  assert.match(answers[1], /appears 2 times/);
  assert.equal(answers[2], "No such file.");
  assert.match(answers[3], /isn't part of the site's pages/);
  assert.match(answers[4], /exact text to find/);
  assert.match(answers[5], /text to put in its place/);
  assert.equal(files.get("/workspace/site/content/a.md"), "cat and cat\n");
});

test("a file the AI only saw the start of can be edited but not written whole", async () => {
  const { repos } = fakeRepos();
  const { box, files } = fakeBox();
  const long = `${"word ".repeat(5000)}THE END\n`;
  files.set("/workspace/site/content/long.md", long);
  files.set("/workspace/site/content/short.md", "short\n");
  const { brain, seen } = scripted(
    { calls: [call("read_file", { path: "content/long.md" }), call("read_file", { path: "content/short.md" })] },
    { calls: [call("write_file", { path: "content/long.md", contents: "oops" }), call("write_file", { path: "content/short.md", contents: "short, rewritten\n" })] },
    { calls: [call("edit_file", { path: "content/long.md", find: "THE END", replace: "THE END!" })] },
    { calls: [call("done", { summary: "Changed two pages.", commit: "fix: change two pages" })] },
  );
  await makeChange(repos, box, brain, "potato", "Change both");
  const tool = (turn: number) => (seen[turn] as { role: string; content: string }[]).filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(tool(1)[0], /cut off: this file is longer/);
  assert.equal(tool(1)[1], "short\n");
  assert.match(tool(2)[2], /only saw the start of that file/);
  assert.equal(tool(2)[3], "Saved.");
  assert.equal(files.get("/workspace/site/content/long.md"), long.replace("THE END", "THE END!"));
  assert.equal(files.get("/workspace/site/content/short.md"), "short, rewritten\n");
});

test("the AI can read the theme in _vendor/ but never change it (#206)", async () => {
  const { repos } = fakeRepos();
  const { box, files, pushes } = fakeBox();
  files.set("/workspace/site/_vendor/heyyy.website/theme/layouts/partials/header.html", "<header>theme</header>\n");
  const listing = box.list;
  box.list = async (dir) => {
    const all = [...files.keys()].map((path) => ({ path: path.slice("/workspace/site/".length), size: 1 }));
    const under = dir.replace(/\/$/, "").slice("/workspace/site".length).replace(/^\//, "");
    return under ? (await listing(dir)).filter((file) => file.path.startsWith(`${under}/`) || under === "") .map((file) => ({ ...file, path: file.path.slice(under.length + 1) })) : all;
  };
  const { brain, seen } = scripted(
    {
      calls: [
        call("list_files", {}),
        call("list_files", { dir: "_vendor/heyyy.website/theme" }),
        call("read_file", { path: "_vendor/heyyy.website/theme/layouts/partials/header.html" }),
        call("read_file", { path: "go.mod" }),
        call("write_file", { path: "_vendor/heyyy.website/theme/layouts/partials/header.html", contents: "x" }),
        call("edit_file", { path: "_vendor/heyyy.website/theme/layouts/partials/header.html", find: "theme", replace: "x" }),
        call("delete_file", { path: "_vendor/heyyy.website/theme/layouts" }),
      ],
    },
    { calls: [call("cannot_do", { reason: "Just looking." })] },
  );
  await makeChange(repos, box, brain, "potato", "Look at the theme");
  const answers = (seen[1] as { role: string; content: string }[]).filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(answers[0], /^content\/_index\.md/);
  assert.match(answers[0], /_vendor\/ \(the theme's files: list it to look inside/);
  assert.doesNotMatch(answers[0], /header\.html/);
  assert.match(answers[1], /layouts\/partials\/header\.html/);
  assert.equal(answers[2], "<header>theme</header>\n");
  assert.match(answers[3], /go\.mod can't be changed/);
  for (const refused of answers.slice(4)) assert.match(refused, /_vendor can't be changed by heyyy/);
  assert.equal(files.get("/workspace/site/_vendor/heyyy.website/theme/layouts/partials/header.html"), "<header>theme</header>\n");
  assert.equal(pushes.length, 0);
});

test("safePath for reading allows the theme, and nothing else more", () => {
  assert.deepEqual(safePath("_vendor/a/b.html", "read"), { path: "_vendor/a/b.html" });
  assert.ok("error" in safePath("_vendor/a/b.html"));
  for (const bad of [".git/config", "go.mod", "worker/index.ts", "../x"]) assert.ok("error" in safePath(bad, "read"), bad);
});
