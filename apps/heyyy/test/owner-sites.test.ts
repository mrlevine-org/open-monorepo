import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { BuildBox } from "../src/build.ts";
import type { Brain, EditBox, ToolCall } from "../src/change.ts";
import worker, { builder } from "../src/index.ts";
import { slugify } from "../src/owner-sites.ts";
import { transport, type Artifacts } from "../src/sites.ts";
import { memoryStore, streamOf, testEnv, testMailer } from "./fakes.ts";

const realPush = transport.push;
const realBox = builder.box;
const realStore = builder.store;
const realEditor = builder.editor;
const realBrain = builder.brain;
afterEach(() => {
  builder.editor = realEditor;
  builder.brain = realBrain;
  transport.push = realPush;
  builder.box = realBox;
  builder.store = realStore;
});

const PASS = JSON.stringify({ pages: 1, checked: 1, violations: [] });

// A build container that "builds" one page, and remembers which site each build was for.
// `failures` builds fail first, like a container restarting mid-build.
function fakeBuilder(options: { failures?: number } = {}) {
  let failures = options.failures ?? 0;
  const builds: string[] = [];
  const { store, objects } = memoryStore();
  builder.store = () => store;
  builder.box = (_env, name): BuildBox => ({
    clone: async () => {
      builds.push(name);
      if (failures-- > 0) throw new Error("StaleProcessHandleError: Process handle refers to a previous runtime incarnation");
    },
    run: async (argv) => ({ exitCode: 0, stdout: argv[0] === "git" ? "abc1234def\n" : argv[0] === "node" ? PASS : "", stderr: "" }),
    list: async () => [{ path: "index.html", size: 1200 }],
    read: async () => streamOf("<h1>Potato</h1>"),
  });
  return { builds, objects };
}

// Artifacts stand-in: `taken` names already exist there, like the real `test-site`. It can hand out tokens, as builds need.
function fakeArtifacts(taken: string[] = []) {
  const created: string[] = [];
  const artifacts = {
    async create(name: string) {
      if (taken.includes(name) || created.includes(name)) throw new Error("repo already exists");
      created.push(name);
      return { name, remote: `https://acct.artifacts.cloudflare.net/git/sites/${name}.git`, token: "t?expires=1" };
    },
    async delete() {
      return true;
    },
    get: async (name: string) => ({
      info: async () => ({ remote: `https://acct.artifacts.cloudflare.net/git/sites/${name}.git` }),
      createToken: async () => ({ plaintext: "t?expires=1" }),
    }),
  } satisfies Artifacts & Record<string, unknown>;
  return { artifacts, created };
}

// A model and Sandbox for one scripted change; remembers what was pushed.
function fakeChanger(turns: { calls: ToolCall[] }[]) {
  const pushes: string[] = [];
  const files = new Map<string, string>([["/workspace/site/content/_index.md", "Welcome!\n"]]);
  builder.editor = (): EditBox => ({
    clone: async () => {},
    run: async (argv) => {
      if (argv[0] === "node") return { exitCode: 0, stdout: PASS, stderr: "" };
      return { exitCode: 0, stdout: argv.includes("rev-parse") ? "abc1234def\n" : files.get(argv[1]) ?? "", stderr: "" };
    },
    list: async () => [{ path: "index.html", size: 1200 }],
    read: async () => streamOf("x"),
    write: async (path, contents) => void files.set(path, contents),
    push: async (remote) => void pushes.push(remote),
  });
  builder.brain = (): Brain => ({ next: async () => ({ content: null, tool_calls: turns.shift()?.calls ?? [] }) });
  return { pushes, files };
}

const callOf = (name: string, args: Record<string, unknown>): ToolCall => ({ id: name, type: "function", function: { name, arguments: JSON.stringify(args) } });

// A signed-in owner, through the real email sign-in. `follow` opens where a 303 points, with its banner cookie, like a browser.
async function signedIn(artifacts: Artifacts) {
  transport.push = async () => {};
  const { mailer, sent } = testMailer();
  const env = testEnv({ ARTIFACTS: artifacts, EMAIL: mailer });
  const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://heyyy.website${path}`, init), env);
  const post = (path: string, fields: Record<string, string>, cookie = "") =>
    call(path, { method: "POST", body: new URLSearchParams(fields), headers: cookie ? { cookie } : {} });

  await post("/auth/email", { email: "owner@example.com" });
  const token = sent[0].text.match(/token=([A-Za-z0-9_-]+)/)![1];
  const session = (await post("/auth/email/verify", { token })).headers.get("set-cookie")!.match(/heyyy_session=([^;]*)/)![1];
  const cookie = `heyyy_session=${session}`;
  const get = (path: string, extra = "") => call(path, { headers: { cookie: extra ? `${cookie}; ${extra}` : cookie } });
  const follow = async (response: Response) => {
    assert.equal(response.status, 303);
    const flash = response.headers.get("set-cookie")?.match(/heyyy_flash=[^;]*/)?.[0] ?? "";
    return get(response.headers.get("location")!, flash);
  };
  return {
    env,
    cookie,
    get,
    post,
    follow,
    home: async () => (await get("/")).text(),
    create: (title: string) => post("/sites", { title }, cookie),
    ask: (name: string, request: string) => post(`/sites/${name}/change`, { request }, cookie),
  };
}

test("names become short site names", () => {
  assert.equal(slugify("Grandma's Bakery!"), "grandmas-bakery");
  assert.equal(slugify("  Café   Olé  "), "cafe-ole");
  assert.equal(slugify("A"), "site-a");
  assert.equal(slugify("!!!"), "site-new");
  assert.ok(slugify("x".repeat(200)).length <= 50);
});

test("a new owner is welcomed with one labeled box to name their site", async () => {
  const owner = await signedIn(fakeArtifacts().artifacts);
  const html = await owner.home();
  assert.match(html, /<h1>Welcome! Let's make your site\.<\/h1>/);
  assert.match(html, /<label for="title">What's your site called\?<\/label>/);
  assert.match(html, /<button type="submit">Make my site<\/button>/);
  assert.match(html, /<button type="submit" class="quiet">Sign out<\/button>/);
});

test("naming a site makes its repo, publishes it, and opens its page with a welcome", async () => {
  const { builds } = fakeBuilder();
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  const response = await owner.create("Grandma's Bakery");
  assert.equal(response.headers.get("location"), "/sites/grandmas-bakery");
  assert.deepEqual(created, ["grandmas-bakery"]);
  assert.deepEqual(builds, ["grandmas-bakery"]);
  const html = await (await owner.follow(response)).text();
  assert.match(html, /<h1>Grandma&#39;s Bakery<\/h1>/);
  assert.match(html, /<div class="banner" role="status"><p><strong>Done!<\/strong> Your site is ready\. Ask for your first change below\.<\/p>/);
});

test("an owner with one site goes straight to its page", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const response = await owner.get("/");
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/sites/potato");
});

test("the site page shows the site, a link to it live, and one box to ask", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const response = await owner.get("/sites/potato");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.equal(html.match(/<h1>/g)?.length, 1);
  assert.match(html, /<iframe src="https:\/\/potato\.heyyy\.website\/" title="Preview of Potato"/);
  assert.match(html, /<a href="https:\/\/potato\.heyyy\.website\/" target="_blank" rel="noopener">potato\.heyyy\.website<span class="visually-hidden"> \(opens in a new tab\)<\/span><\/a>/);
  assert.match(html, /<label for="request">What should change\?<\/label>/);
  assert.match(html, /<button type="submit">Ask heyyy<\/button>/);
  // No plumbing for owners (heyyy ADR 0010).
  assert.doesNotMatch(html, /Build|commit|<code>|bytes/);
  // One site: no list of sites to go back to; no banner without a request.
  assert.doesNotMatch(html, /All your sites|class="banner"/);
});

test("owners with two or more sites pick one, and each page links back to the list", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  await owner.create("Bakery");
  const home = await owner.home();
  assert.match(home, /<h1>Your sites<\/h1>/);
  assert.match(home, /<a href="\/sites\/potato"><strong>Potato<\/strong><\/a>/);
  assert.match(home, /<a href="\/sites\/bakery"><strong>Bakery<\/strong><\/a>/);
  assert.match(home, /<label for="title">Make another site<\/label>/);
  assert.match(await (await owner.get("/sites/bakery")).text(), /<a href="\/">All your sites<\/a>/);
});

test("a name that's taken in Artifacts gets a short random ending, and nothing is half-made", async () => {
  fakeBuilder();
  const { artifacts, created } = fakeArtifacts(["test-site"]);
  const owner = await signedIn(artifacts);
  await owner.create("Test Site");
  assert.equal(created.length, 1);
  assert.match(created[0], /^test-site-[a-z2-9]{4}$/);
  const rows = await owner.env.DB.prepare("SELECT name FROM sites").bind().all<{ name: string }>();
  assert.deepEqual(rows.results.map((row) => row.name), [created[0]]);
});

test("two sites with the same name both work", async () => {
  fakeBuilder();
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  await owner.create("My Site");
  await owner.create("My Site");
  assert.equal(created[0], "my-site");
  assert.match(created[1], /^my-site-[a-z2-9]{4}$/);
});

test("an owner can have up to 3 sites for now", async () => {
  fakeBuilder();
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  for (const title of ["One", "Two", "Three"]) await owner.create(title);
  const fourth = await owner.create("Four");
  assert.equal(fourth.status, 400);
  assert.match(await fourth.text(), /role="alert"><strong>You can have up to 3 sites for now\./);
  assert.equal(created.length, 3);
  assert.doesNotMatch(await owner.home(), /Make another site/);
});

test("an empty name gets a clear message", async () => {
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  const response = await owner.create("   ");
  assert.equal(response.status, 400);
  assert.match(await response.text(), /Give your site a name/);
  assert.equal(created.length, 0);
});

test("making a site or opening a site page needs signing in", async () => {
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  assert.equal((await owner.post("/sites", { title: "Sneaky" })).status, 303);
  assert.equal(created.length, 0);
  const page = await worker.fetch(new Request("https://heyyy.website/sites/potato"), owner.env);
  assert.equal(page.status, 303);
});

test("nobody can open, change or republish a site that isn't theirs", async () => {
  const { builds } = fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  assert.equal((await owner.get("/sites/someone-elses")).status, 404);
  assert.equal((await owner.ask("someone-elses", "x")).status, 404);
  assert.equal((await owner.post("/sites/someone-elses/publish", {}, owner.cookie)).status, 404);
  assert.deepEqual(builds, []);
});

test("asking for a change edits the site, publishes it, and says Done with what changed", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const { pushes, files } = fakeChanger([
    { calls: [callOf("write_file", { path: "content/_index.md", contents: "Hello!\n" })] },
    { calls: [callOf("done", { summary: "Changed the greeting to Hello." })] },
  ]);
  const response = await owner.ask("potato", "Say Hello");
  assert.equal(response.headers.get("location"), "/sites/potato");
  assert.equal(files.get("/workspace/site/content/_index.md"), "Hello!\n");
  assert.equal(pushes.length, 1);
  const page = await owner.follow(response);
  assert.match(page.headers.get("set-cookie") ?? "", /heyyy_flash=; Path=\/sites\/potato;.*Max-Age=0/);
  const html = await page.text();
  assert.match(html, /<p><strong>Done!<\/strong> Changed the greeting to Hello\.<\/p><p><a href="https:\/\/potato\.heyyy\.website\/" target="_blank" rel="noopener">See it live/);
  // The banner shows once: the next visit is a plain page.
  assert.doesNotMatch(await (await owner.get("/sites/potato")).text(), /class="banner"/);
});

test("a request heyyy can't answer says so plainly on the site page, and nothing is published", async () => {
  const { builds } = fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  fakeChanger([{ calls: [callOf("cannot_do", { reason: "It can't take payments yet." })] }]);
  const html = await (await owner.follow(await owner.ask("potato", "Add a checkout"))).text();
  assert.match(html, /<div class="banner" role="alert"><p><strong>heyyy can't do that yet\.<\/strong> It can&#39;t take payments yet\.<\/p><p>Nothing on your site changed\.<\/p><\/div>/);
  assert.equal(builds.length, 1);
});

test("an empty request is turned back with a message", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  fakeChanger([]);
  const html = await (await owner.follow(await owner.ask("potato", "   "))).text();
  assert.match(html, /That didn&#39;t work\.|That didn't work\./);
  assert.match(html, /Say what you&#39;d like to change\./);
});

test("a change that's saved but not published says so, and Try again publishes it", async () => {
  const { builds } = fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  fakeChanger([
    { calls: [callOf("write_file", { path: "content/_index.md", contents: "Hello!\n" })] },
    { calls: [callOf("done", { summary: "Changed the greeting." })] },
  ]);
  fakeBuilder({ failures: 2 });
  const html = await (await owner.follow(await owner.ask("potato", "Say Hello"))).text();
  assert.match(html, /<strong>Your change is saved, but it isn't live yet\.<\/strong> Changed the greeting\./);
  assert.match(html, /<form method="post" action="\/sites\/potato\/publish"><button type="submit">Try again<\/button><\/form>/);
  fakeBuilder();
  const again = await (await owner.follow(await owner.post("/sites/potato/publish", {}, owner.cookie))).text();
  assert.match(again, /<strong>Done!<\/strong> Your site is up to date\./);
  assert.ok(builds.length >= 1);
});

test("a publish that hits a restarting container is tried once more", async () => {
  const { builds } = fakeBuilder({ failures: 1 });
  const owner = await signedIn(fakeArtifacts().artifacts);
  const html = await (await owner.follow(await owner.create("Potato"))).text();
  assert.match(html, /<strong>Done!<\/strong> Your site is ready\./);
  assert.deepEqual(builds, ["potato", "potato"]);
});

test("a publish that keeps failing stops after the retry", async () => {
  const { builds } = fakeBuilder({ failures: 5 });
  const owner = await signedIn(fakeArtifacts().artifacts);
  const html = await (await owner.follow(await owner.create("Potato"))).text();
  assert.match(html, /heyyy made your site but couldn&#39;t put it online yet\./);
  assert.equal(builds.length, 2);
});

test("a banner cookie that's been tampered with is ignored", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  for (const bad of ["heyyy_flash=not-json", `heyyy_flash=${encodeURIComponent(JSON.stringify({ kind: "evil", text: "<script>" }))}`]) {
    const html = await (await owner.get("/sites/potato", bad)).text();
    assert.doesNotMatch(html, /class="banner"|&#60;script&#62;/);
  }
  const escaped = await (await owner.get("/sites/potato", `heyyy_flash=${encodeURIComponent(JSON.stringify({ kind: "done", text: "<b>hi</b>" }))}`)).text();
  assert.match(escaped, /&#60;b&#62;hi&#60;\/b&#62;/);
});

test("a new site offers new-site ideas, hidden until the page's script shows them", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const html = await (await owner.get("/sites/potato")).text();
  assert.match(html, /<div class="chips" role="group" aria-label="Ideas to try" hidden>/);
  assert.match(html, /<button type="button" class="chip" data-request="Add our opening hours">Add our opening hours<\/button>/);
  assert.match(html, /placeholder="Write a short welcome about us"/);
  assert.match(html, /chips\.hidden = false;/);
  assert.doesNotMatch(html, /Recent changes/);
});

test("each change is listed under Recent changes, newest first, and the ideas move on", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  for (const summary of ["Changed the title to Hello.", "Made the welcome text grey."]) {
    fakeChanger([{ calls: [callOf("write_file", { path: "content/_index.md", contents: summary })] }, { calls: [callOf("done", { summary })] }]);
    await owner.ask("potato", "do it");
  }
  const html = await (await owner.get("/sites/potato")).text();
  assert.match(html, /<h2>Recent changes<\/h2>\n<ul>\n<li>Made the welcome text grey\. <span class="muted">just now<\/span><\/li>\n<li>Changed the title to Hello\. <span class="muted">just now<\/span><\/li>/);
  assert.match(html, /data-request="Add an About page"/);
  const rows = await owner.env.DB.prepare("SELECT request, commit_sha FROM changes").bind().all<{ request: string; commit_sha: string }>();
  assert.deepEqual({ ...rows.results[0] }, { request: "do it", commit_sha: "abc1234def" });
});

test("a miss isn't listed as a change", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  fakeChanger([{ calls: [callOf("cannot_do", { reason: "Can't." })] }]);
  await owner.ask("potato", "Add a checkout");
  assert.doesNotMatch(await (await owner.get("/sites/potato")).text(), /Recent changes/);
});
