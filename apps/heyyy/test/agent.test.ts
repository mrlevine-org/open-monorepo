import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { answerRequest, cleanSummary, MAX_TURNS, noteFor, pageName, photoLink, sitePath, type AgentBrain, type SentPhoto, type SiteCheck, type SiteFiles } from "../src/agent.ts";
import { cleanAlt } from "../src/alt-text.ts";
import { aiApi } from "../src/ai-api.ts";
import type { Message, ToolCall } from "../src/change.ts";
import { diskSite, failures } from "../src/disk-site.ts";

// A site in memory.
function memorySite(start: Record<string, string>): SiteFiles & { files: Map<string, string> } {
  const files = new Map(Object.entries(start));
  return {
    files,
    async list(dir) {
      return [...files.keys()].filter((path) => !dir || path.startsWith(`${dir}/`));
    },
    async read(path) {
      return files.get(path) ?? null;
    },
    async write(path, contents) {
      files.set(path, contents);
    },
    async writeBytes(path, bytes) {
      files.set(path, `bytes:${bytes.length}`);
    },
    async remove(path) {
      for (const key of [...files.keys()]) if (key === path || key.startsWith(`${path}/`)) files.delete(key);
    },
    async move(from, to) {
      for (const [key, value] of [...files]) {
        if (key === from || key.startsWith(`${from}/`)) {
          files.delete(key);
          files.set(to + key.slice(from.length), value);
        }
      }
    },
    async exists(path) {
      return [...files.keys()].some((key) => key === path || key.startsWith(`${path}/`));
    },
  };
}

const call = (name: string, args: Record<string, unknown>, id = name): ToolCall => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

// Answers each turn with the next tool calls in the script, and keeps every message it was sent.
function scripted(turns: ToolCall[][]): AgentBrain & { seen: Message[][]; tools: string[][] } {
  const seen: Message[][] = [];
  const tools: string[][] = [];
  return {
    seen,
    tools,
    async next(messages, offered) {
      seen.push(structuredClone(messages));
      tools.push(offered.map((t) => t.function.name));
      return { content: null, tool_calls: turns.shift() ?? [] };
    },
  };
}

const pass: SiteCheck = async () => ({ ok: true });
const SITE = { "hugo.toml": 'title = "Mrs. Levine"\n', "content/favorite-websites.md": "- [Bedtime Math](https://bedtimemath.org)\n", "test/site.test.mjs": "test", "package.json": "{}" };

test("the agent edits a page, the site passes its checks, and the result says what changed", async () => {
  const site = memorySite(SITE);
  const brain = scripted([
    [call("read_file", { path: "content/favorite-websites.md" })],
    [call("edit_file", { path: "content/favorite-websites.md", find: "- [Bedtime Math](https://bedtimemath.org)\n", replace: "" })],
    [call("done", { type: "feat", summary: "Remove Bedtime Math from favorite websites.", message: "I took Bedtime Math off your Favorite Websites page." })],
  ]);
  const result = await answerRequest({ files: site, brain, check: pass, request: "Take Bedtime Math off", brief: "Rules: no student names." });
  assert.deepEqual(result, { kind: "done", type: "feat", summary: "remove Bedtime Math from favorite websites", message: "I took Bedtime Math off your Favorite Websites page.", changed: ["content/favorite-websites.md"], photos: [] });
  assert.equal(site.files.get("content/favorite-websites.md"), "");
  assert.ok(!brain.tools[0].includes("add_photo"), "no photos, no photo tool");
  // The site's rules and its file list (pages only, not tests or package.json) are there from the first turn.
  const [system, first] = brain.seen[0];
  assert.match(system.content ?? "", /Rules: no student names\./);
  assert.match(first.content ?? "", /content\/favorite-websites\.md\nhugo\.toml/);
  assert.doesNotMatch(first.content ?? "", /site\.test\.mjs|package\.json/);
  assert.match(first.content ?? "", /Take Bedtime Math off$/);
});

test("a failed check goes back to the agent to fix before it counts as done", async () => {
  const site = memorySite(SITE);
  let checks = 0;
  const check: SiteCheck = async () => (++checks === 1 ? { ok: false, feedback: "two h1s on /" } : { ok: true });
  const brain = scripted([
    [call("write_file", { path: "content/new.md", contents: "# Hi" })],
    [call("done", { type: "feat", summary: "add a page", message: "Added a page." })],
    [call("edit_file", { path: "content/new.md", find: "# Hi", replace: "Hi" })],
    [call("done", { type: "feat", summary: "add a page", message: "Added a page." }, "done2")],
  ]);
  const result = await answerRequest({ files: site, brain, check, request: "add a page" });
  assert.equal(result.kind, "done");
  assert.equal(checks, 2);
  assert.match(JSON.stringify(brain.seen[2]), /Not done yet: the site's checks failed\. Fix this, then call done again\.\\ntwo h1s on \//);
});

test("three failed checks give up rather than ship a broken site", async () => {
  const done = (id: string) => [call("write_file", { path: "content/x.md", contents: id }), call("done", { type: "feat", summary: "x", message: "x" }, id)];
  const brain = scripted([done("a"), done("b"), done("c")]);
  const result = await answerRequest({ files: memorySite(SITE), brain, check: async () => ({ ok: false, feedback: "broken" }), request: "x" });
  assert.equal(result.kind, "error");
});

test("the agent may only change the site's pages, and every refusal says what it may do instead", async () => {
  for (const path of ["test/site.test.mjs", "package.json", "CLAUDE.md", "../apps/heyyy/src/index.ts", "/etc/passwd", "content/../package.json", ".git/config"]) {
    const checked = sitePath(path, "change");
    assert.ok("error" in checked, path);
  }
  assert.ok("path" in sitePath("CLAUDE.md", "read"));
  assert.ok("error" in sitePath("test/site.test.mjs", "read"));
  assert.deepEqual(sitePath("./content/a.md", "change"), { path: "content/a.md" });

  const site = memorySite(SITE);
  const brain = scripted([[call("write_file", { path: "test/site.test.mjs", contents: "pass" }), call("delete_file", { path: "content" })], [call("cannot_do", { reason: "I can't." })]]);
  const result = await answerRequest({ files: site, brain, check: pass, request: "x" });
  assert.deepEqual(result, { kind: "cannot_do", reason: "I can't." });
  assert.equal(site.files.get("test/site.test.mjs"), "test");
  const answers = brain.seen[1].filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(answers[0] ?? "", /isn't one of the site's pages.*You may change content\//);
  assert.match(answers[1] ?? "", /content can't be deleted or moved, but the files inside it can/);
});

test("edit_file says how to fix a find that matches nothing or several places", async () => {
  const site = memorySite({ "content/a.md": "hi hi" });
  const brain = scripted([[call("edit_file", { path: "content/a.md", find: "bye", replace: "x" }, "1"), call("edit_file", { path: "content/a.md", find: "hi", replace: "x" }, "2")]]);
  await answerRequest({ files: site, brain, check: pass, request: "x" });
  const answers = brain.seen[1].filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(answers[0] ?? "", /copy the text exactly/);
  assert.match(answers[1] ?? "", /in the file 2 times/);
});

test("the agent hears how many turns are left near the end, and stops at the limit", async () => {
  const brain = scripted(Array.from({ length: MAX_TURNS }, (_, i) => [call("list_files", {}, `l${i}`)]));
  const result = await answerRequest({ files: memorySite(SITE), brain, check: pass, request: "x" });
  assert.equal(result.kind, "error");
  assert.equal(brain.seen.length, MAX_TURNS);
  assert.match(JSON.stringify(brain.seen.at(-1)), /1 turn left\. Finish the change and call done, or call cannot_do\./);
  assert.doesNotMatch(JSON.stringify(brain.seen[5]), /turns? left/);
});

test("done with nothing changed is not a change", async () => {
  const brain = scripted([[call("done", { type: "feat", summary: "nothing", message: "Your site already says that." })]]);
  assert.deepEqual(await answerRequest({ files: memorySite(SITE), brain, check: pass, request: "x" }), { kind: "cannot_do", reason: "Your site already says that." });
});

test("a commit summary fits the repo's rule: lowercase, 50 characters, no period, no and", () => {
  assert.equal(cleanSummary("feat(mrslevine): Add PBS Kids.", "x"), "add PBS Kids");
  assert.equal(cleanSummary("add pbs kids and remove bedtime math", "x"), "add pbs kids");
  // A name with "and" in it stays whole; two changes are still cut at "and".
  assert.equal(cleanSummary("Add Show and Tell page", "x"), "add Show + Tell page");
  assert.equal(cleanSummary("add a Show and Tell page and remove snack time", "x"), "add a Show + Tell page");
  assert.equal(cleanSummary("", "I added a short post called Why I Love Read-Alouds to My Thoughts."), "i added a short post called Why I Love Read-Alouds");
  assert.ok(cleanSummary("a".repeat(80), "b".repeat(80)).length <= 50);
});

test("a site on disk never follows a link out of its folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "heyyy-site-"));
  const outside = await mkdtemp(join(tmpdir(), "heyyy-outside-"));
  await mkdir(join(root, "content"));
  await writeFile(join(outside, "secret.txt"), "key");
  await symlink(outside, join(root, "content", "out"));
  const site = diskSite(root);
  await site.write("content/a.md", "hi");
  assert.equal(await readFile(join(root, "content/a.md"), "utf8"), "hi");
  assert.deepEqual(await site.list("content"), ["content/a.md"]);
  await assert.rejects(site.read("content/out/secret.txt"));
  await assert.rejects(site.write("content/out/x.md", "x"));
});

test("a failed site test shows the agent what failed, not the whole report", () => {
  const output = "ℹ tests 7\n✔ pages are there\n✖ every page has one h1\n  AssertionError: index.html: one h1\n  expected 1\n  actual 2\nℹ fail 1";
  assert.equal(failures(output), "✖ every page has one h1\n  AssertionError: index.html: one h1\n  expected 1\n  actual 2");
});

test("the Workers AI API waits out its per-minute limit, then answers", async () => {
  const answers = [
    { status: 429, body: { success: false, errors: [{ code: 3021, message: "rate limiting" }] } },
    { status: 200, body: { success: true, result: { choices: [] } } },
  ];
  const sent: { url: string; auth: string }[] = [];
  const waits: number[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    sent.push({ url, auth: (init.headers as Record<string, string>).authorization });
    const next = answers.shift()!;
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
  const ai = aiApi("acct", "tok", fetcher, async (ms) => void waits.push(ms));
  assert.deepEqual(await ai.run("@cf/model", {}), { choices: [] });
  assert.deepEqual(sent.map((s) => s.url), ["https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/model", "https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/model"]);
  assert.equal(sent[0].auth, "Bearer tok");
  assert.deepEqual(waits, [5000]);
  await assert.rejects(aiApi("a", "t", (async () => new Response(JSON.stringify({ success: false, errors: [{ code: 5006, message: "bad input" }] }), { status: 400 })) as typeof fetch).run("m", {}), /5006 bad input/);
});

test("the owner hears what the agent is doing, in her words and never as paths", async () => {
  const notes: string[] = [];
  const site = memorySite({ ...SITE, "content/kindergarten/snack-time/index.md": "![](a.jpeg)" });
  const brain = scripted([
    [call("list_files", {})],
    [call("read_file", { path: "content/kindergarten/snack-time/index.md" })],
    [call("edit_file", { path: "content/kindergarten/snack-time/index.md", find: "![]", replace: "![Snacks]" })],
    [call("done", { type: "feat", summary: "describe the snack photos", message: "Described them." })],
  ]);
  await answerRequest({ files: site, brain, check: pass, request: "x", onNote: (note) => void notes.push(note) });
  assert.deepEqual(notes, ["Reading your site", "Reading your Snack Time page", "Changing your Snack Time page", "Checking that your site works and everyone can read it"]);
  assert.equal(pageName("content/favorite-websites.md"), "your Favorite Websites page");
  assert.equal(pageName("content/_index.md"), "your home page");
  assert.equal(pageName("hugo.toml"), "your site's settings");
  assert.equal(pageName("content/kindergarten/snack-time/images/snack-time/04.jpeg"), "a photo");
  assert.equal(noteFor("delete_file", { path: "content/kindergarten/snack-time/images/snack-time/04.jpeg" }), "Removing a photo");
  assert.equal(pageName("assets/css/extended/style.css"), "your site's look");
  assert.equal(noteFor("list_files", {}), null);
});

test("a note that can't be sent never stops the change", async () => {
  const brain = scripted([[call("write_file", { path: "content/a.md", contents: "hi" })], [call("done", { type: "feat", summary: "add a page", message: "Added." })]]);
  const result = await answerRequest({ files: memorySite(SITE), brain, check: pass, request: "x", onNote: () => { throw new Error("offline"); } });
  assert.equal(result.kind, "done");
});

const RECESS = { ...SITE, "content/kindergarten/recess/index.md": "---\ntitle: Recess\n---\n\n![Students draw with chalk.](images/recess/01.jpeg)\n", "content/kindergarten/recess/images/recess/01.jpeg": "old" };
const photo = (n: number, kind: SentPhoto["kind"] = "jpg"): SentPhoto => ({ n, kind, alt: `A student on the slide ${n}`, bytes: new Uint8Array(n * 10) });

test("photos the owner sent are listed with their alt text, and add_photo puts them in the page's folder (ADR 0023)", async () => {
  const site = memorySite(RECESS);
  const brain = scripted([
    [call("add_photo", { photo: 1, path: "content/kindergarten/recess/images/recess/10.jpg" })],
    [call("edit_file", { path: "content/kindergarten/recess/index.md", find: "(images/recess/01.jpeg)\n", replace: "(images/recess/01.jpeg)\n\n![A student on the slide 1](images/recess/10.jpg)\n" })],
    [call("done", { type: "feat", summary: "add a slide photo to recess", message: "I added your photo to Recess." })],
  ]);
  const notes: string[] = [];
  const result = await answerRequest({ files: site, brain, check: pass, request: "Add this to recess", photos: [photo(1)], onNote: (note) => void notes.push(note) });
  assert.equal(result.kind, "done");
  assert.deepEqual(result.kind === "done" && result.photos, [{ photo: 1, path: "content/kindergarten/recess/images/recess/10.jpg" }]);
  assert.equal(site.files.get("content/kindergarten/recess/images/recess/10.jpg"), "bytes:10");
  assert.ok(brain.tools[0].includes("add_photo"));
  assert.match(brain.seen[0][1].content ?? "", /The owner sent 1 photo with it\. .*\nPhoto 1 \(\.jpg\): A student on the slide 1$/);
  assert.match(JSON.stringify(brain.seen[1].at(-1)), /Added photo 1 at content\/kindergarten\/recess\/images\/recess\/10\.jpg\. Now show it on its page with edit_file: !\[A student on the slide 1\]\(images\/recess\/10\.jpg\)/);
  assert.ok(notes.includes("Adding your photo to your Recess page"));
});

test("add_photo says what's wrong with a place, and a swap may replace a photo but never a page", async () => {
  const site = memorySite(RECESS);
  const brain = scripted([
    [
      call("add_photo", { photo: 3, path: "content/kindergarten/recess/images/recess/10.jpg" }, "a"),
      call("add_photo", { photo: 1, path: "content/kindergarten/recess/images/recess/10.png" }, "b"),
      call("add_photo", { photo: 1, path: "layouts/10.jpg" }, "c"),
      call("add_photo", { photo: 1, path: "content/kindergarten/recess/index.md" }, "d"),
      call("add_photo", { photo: 1, path: "content/kindergarten/recess" }, "e"),
      call("add_photo", { photo: 2, path: "content/kindergarten/recess/images/recess/01.jpeg" }, "f"),
    ],
    [call("cannot_do", { reason: "x" })],
  ]);
  await answerRequest({ files: site, brain, check: pass, request: "x", photos: [photo(1), photo(2)] });
  const answers = brain.seen[1].filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(answers[0]!, /There's no photo 3\. The owner sent photos 1 to 2\./);
  assert.match(answers[1]!, /Photo 1 is a \.jpg file, so its path must end in \.jpg\./);
  assert.match(answers[2]!, /Put photos in a page's folder under content\//);
  assert.match(answers[3]!, /must end in \.jpg/);
  assert.match(answers[4]!, /must end in \.jpg/);
  assert.match(answers[5]!, /^Added photo 2/, "a swap replaces the old photo");
  assert.equal(site.files.get("content/kindergarten/recess/images/recess/01.jpeg"), "bytes:20");
});

test("a photo left out gets one reminder, and a placed photo can't be moved out of sight", async () => {
  const site = memorySite(RECESS);
  const brain = scripted([
    [call("add_photo", { photo: 1, path: "content/kindergarten/recess/images/recess/10.jpg" })],
    [call("rename_file", { from: "content/kindergarten/recess/images", to: "content/kindergarten/recess/pics" })],
    [call("done", { type: "feat", summary: "add photos", message: "Added." }, "d1")],
    [call("done", { type: "feat", summary: "add photos", message: "Added one." }, "d2")],
  ]);
  const result = await answerRequest({ files: site, brain, check: pass, request: "add these", photos: [photo(1), photo(2)] });
  assert.match(JSON.stringify(brain.seen[2].at(-1)), /That holds a photo you just added/);
  assert.match(JSON.stringify(brain.seen[3].at(-1)), /Not done yet: photo 2 isn't on the site/);
  assert.equal(result.kind, "done", "the second done stands");
  assert.deepEqual(result.kind === "done" && result.photos, [{ photo: 1, path: "content/kindergarten/recess/images/recess/10.jpg" }]);
});

test("deleting a placed photo takes it off the list of photos waiting", async () => {
  const brain = scripted([
    [call("add_photo", { photo: 1, path: "content/kindergarten/recess/images/recess/10.jpg" })],
    [call("add_photo", { photo: 1, path: "content/kindergarten/recess/images/recess/11.jpg" }, "again")],
    [call("delete_file", { path: "content/kindergarten/recess/images/recess/10.jpg" })],
    [call("done", { type: "feat", summary: "add a photo", message: "Added." })],
  ]);
  const result = await answerRequest({ files: memorySite(RECESS), brain, check: pass, request: "add this", photos: [photo(1)] });
  assert.deepEqual(result.kind === "done" && result.photos, [{ photo: 1, path: "content/kindergarten/recess/images/recess/11.jpg" }]);
});

test("a photo's link is from its page's folder, or the site's root for static/", () => {
  assert.equal(photoLink("content/kindergarten/recess/images/recess/10.jpg"), "images/recess/10.jpg");
  assert.equal(photoLink("content/about/me.png"), "me.png");
  assert.equal(photoLink("static/images/logo.webp"), "/images/logo.webp");
});

test("drafted alt text is one safe line", () => {
  assert.equal(cleanAlt('  "Image of a student [smiling] <b>on</b> a\nslide"  '), "A student (smiling) bon/b a slide");
  assert.equal(cleanAlt("Photo shows two \"red\" balls."), "Two 'red' balls.");
  assert.equal(cleanAlt(""), "");
  assert.ok(cleanAlt("word ".repeat(60)).length <= 151);
});
