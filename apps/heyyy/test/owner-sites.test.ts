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

// A build container that "builds" one page, and remembers which site it was made for.
function fakeBuilder() {
  const boxes: string[] = [];
  const { store } = memoryStore();
  builder.store = () => store;
  builder.box = (_env, name): BuildBox => {
    boxes.push(name);
    return {
      clone: async () => {},
      run: async (argv) => ({ exitCode: 0, stdout: argv[0] === "git" ? "abc1234def\n" : "", stderr: "" }),
      list: async () => [{ path: "index.html", size: 1200 }],
      read: async () => streamOf("<h1>Potato</h1>"),
    };
  };
  return boxes;
}

// Artifacts that can also hand out a read token, as the build needs.
function buildableArtifacts() {
  const { artifacts } = fakeArtifacts();
  return {
    ...artifacts,
    get: async (name: string) => ({
      info: async () => ({ remote: `https://acct.artifacts.cloudflare.net/git/sites/${name}.git` }),
      createToken: async () => ({ plaintext: "t?expires=1" }),
    }),
  };
}

// Artifacts stand-in: `taken` names already exist there, like the real `test-site`.
function fakeArtifacts(taken: string[] = []) {
  const created: string[] = [];
  const artifacts: Artifacts = {
    async create(name) {
      if (taken.includes(name) || created.includes(name)) throw new Error("repo already exists");
      created.push(name);
      return { name, remote: `https://acct.artifacts.cloudflare.net/git/sites/${name}.git`, token: "t?expires=1" };
    },
    async delete() {
      return true;
    },
  };
  return { artifacts, created };
}

// A signed-in owner, through the real email sign-in.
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
  return {
    env,
    home: async () => (await call("/", { headers: { cookie } })).text(),
    create: (title: string) => post("/sites", { title }, cookie),
    build: (name: string) => post(`/sites/${name}/build`, {}, cookie),
    cookie,
    post,
  };
}

test("names become short site names", () => {
  assert.equal(slugify("Grandma's Bakery!"), "grandmas-bakery");
  assert.equal(slugify("  Café   Olé  "), "cafe-ole");
  assert.equal(slugify("A"), "site-a");
  assert.equal(slugify("!!!"), "site-new");
  assert.ok(slugify("x".repeat(200)).length <= 50);
});

test("a signed-in owner with no site sees a labeled box to name one", async () => {
  const owner = await signedIn(fakeArtifacts().artifacts);
  const html = await owner.home();
  assert.match(html, /You don't have a site yet/);
  assert.match(html, /<label for="title">Site name<\/label>/);
  assert.match(html, /<button type="submit">Create my site<\/button>/);
});

test("creating a site makes its repo and lists it as the owner's", async () => {
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  const response = await owner.create("Grandma's Bakery");
  assert.equal(response.status, 303);
  assert.deepEqual(created, ["grandmas-bakery"]);
  const html = await owner.home();
  assert.match(html, /<h1>Your sites<\/h1>/);
  assert.match(html, /<strong>Grandma&#39;s Bakery<\/strong> \(grandmas-bakery\)/);
});

test("a name that's taken in Artifacts gets a short random ending, and nothing is half-made", async () => {
  const { artifacts, created } = fakeArtifacts(["test-site"]);
  const owner = await signedIn(artifacts);
  await owner.create("Test Site");
  assert.equal(created.length, 1);
  assert.match(created[0], /^test-site-[a-z2-9]{4}$/);
  const rows = await owner.env.DB.prepare("SELECT name FROM sites").bind().all<{ name: string }>();
  assert.deepEqual(rows.results.map((row) => row.name), [created[0]]);
});

test("two sites with the same name both work", async () => {
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  await owner.create("My Site");
  await owner.create("My Site");
  assert.equal(created[0], "my-site");
  assert.match(created[1], /^my-site-[a-z2-9]{4}$/);
});

test("an owner can have up to 3 sites for now", async () => {
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  for (const title of ["One", "Two", "Three"]) await owner.create(title);
  const fourth = await owner.create("Four");
  assert.equal(fourth.status, 400);
  assert.match(await fourth.text(), /role="alert"><strong>You can have up to 3 sites for now\./);
  assert.equal(created.length, 3);
  assert.doesNotMatch(await owner.home(), /Create my site/);
});

test("an empty name gets a clear message", async () => {
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  const response = await owner.create("   ");
  assert.equal(response.status, 400);
  assert.match(await response.text(), /Give your site a name/);
  assert.equal(created.length, 0);
});

test("creating a site without signing in makes nothing", async () => {
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  const response = await owner.post("/sites", { title: "Sneaky" });
  assert.equal(response.status, 303);
  assert.equal(created.length, 0);
});

test("each site has its own Build button, named for the site", async () => {
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const html = await owner.home();
  assert.match(html, /<form method="post" action="\/sites\/potato\/build"><button type="submit" aria-label="Build Potato">Build<\/button><\/form>/);
});

test("building a site shows its pages, files and commit", async () => {
  const boxes = fakeBuilder();
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const response = await owner.build("potato");
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.deepEqual(boxes, ["potato"]);
  assert.match(html, /<h1>Built potato<\/h1>/);
  assert.match(html, /1 page, 1 file, in \d+\.\d seconds\./);
  assert.match(html, /<code>abc1234<\/code>/);
  assert.match(html, /<li><code>index\.html<\/code> \(1,200 bytes\)<\/li>/);
  assert.match(html, /Live at <a href="https:\/\/potato\.heyyy\.website\/">potato\.heyyy\.website<\/a><\/strong> \(1 file\)/);
});

test("nobody can build a site that isn't theirs", async () => {
  const boxes = fakeBuilder();
  const owner = await signedIn(buildableArtifacts());
  const response = await owner.build("someone-elses-site");
  assert.equal(response.status, 404);
  assert.deepEqual(boxes, []);
});

test("building without signing in builds nothing", async () => {
  const boxes = fakeBuilder();
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const response = await owner.post("/sites/potato/build", {});
  assert.equal(response.status, 303);
  assert.deepEqual(boxes, []);
});

// A model and Sandbox for one scripted change; remembers what was pushed.
function fakeChanger(turns: { calls: ToolCall[] }[]) {
  const pushes: string[] = [];
  const files = new Map<string, string>([["/workspace/site/content/_index.md", "Welcome!\n"]]);
  builder.editor = (): EditBox => ({
    clone: async () => {},
    run: async (argv) => {
      if (argv[0] === "node") return { exitCode: 0, stdout: JSON.stringify({ pages: 1, checked: 1, violations: [] }), stderr: "" };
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

test("each site has a labeled box to ask for a change", async () => {
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const html = await owner.home();
  assert.match(html, /<label for="request-potato">What should change on Potato\?<\/label>/);
  assert.match(html, /<button type="submit">Ask heyyy<\/button>/);
});

test("asking for a change edits the site, then rebuilds and publishes it", async () => {
  fakeBuilder();
  const { pushes, files } = fakeChanger([
    { calls: [callOf("write_file", { path: "content/_index.md", contents: "Hello!\n" })] },
    { calls: [callOf("done", { summary: "Changed the greeting." })] },
  ]);
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const response = await owner.post("/sites/potato/change", { request: "Say Hello" }, owner.cookie);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Changed the greeting\./);
  assert.match(html, /Live at/);
  assert.equal(files.get("/workspace/site/content/_index.md"), "Hello!\n");
  assert.equal(pushes.length, 1);
});

test("a request heyyy can't answer says so plainly, and nothing is built", async () => {
  const boxes = fakeBuilder();
  fakeChanger([{ calls: [callOf("cannot_do", { reason: "heyyy can't take payments yet." })] }]);
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const response = await owner.post("/sites/potato/change", { request: "Add a checkout" }, owner.cookie);
  const html = await response.text();
  assert.match(html, /<h1>heyyy can't do that yet<\/h1>/);
  assert.match(html, /can&#39;t take payments yet/);
  assert.match(html, /Nothing on your site changed/);
  assert.deepEqual(boxes, []);
});

test("changes need a signed-in owner of that site, and a request", async () => {
  fakeBuilder();
  fakeChanger([]);
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const signedOut = await owner.post("/sites/potato/change", { request: "x" });
  assert.equal(signedOut.status, 303);
  assert.equal((await owner.post("/sites/someone-elses/change", { request: "x" }, owner.cookie)).status, 404);
  assert.equal((await owner.post("/sites/potato/change", { request: "   " }, owner.cookie)).status, 400);
});

// A build box whose first clone fails like a container restarting; the rest works.
function restartingBuilder(failures: number) {
  let left = failures;
  const clones: number[] = [];
  const { store } = memoryStore();
  builder.store = () => store;
  builder.box = (): BuildBox => ({
    clone: async () => {
      clones.push(clones.length);
      if (left-- > 0) throw new Error("StaleProcessHandleError: Process handle refers to a previous runtime incarnation");
    },
    run: async (argv) => ({ exitCode: 0, stdout: argv[0] === "git" ? "abc1234def\n" : "", stderr: "" }),
    list: async () => [{ path: "index.html", size: 1200 }],
    read: async () => streamOf("<h1>Potato</h1>"),
  });
  return clones;
}

test("a build that hits a restarting container is tried once more", async () => {
  const clones = restartingBuilder(1);
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const response = await owner.build("potato");
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Live at/);
  assert.equal(clones.length, 2);
});

test("a build that keeps failing stops after the retry", async () => {
  const clones = restartingBuilder(5);
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  assert.equal((await owner.build("potato")).status, 502);
  assert.equal(clones.length, 2);
});

test("when the build fails after a change, the page says the change is saved", async () => {
  restartingBuilder(5);
  fakeChanger([
    { calls: [callOf("write_file", { path: "content/_index.md", contents: "Hello!\n" })] },
    { calls: [callOf("done", { summary: "Changed the greeting." })] },
  ]);
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const response = await owner.post("/sites/potato/change", { request: "Say Hello" }, owner.cookie);
  assert.equal(response.status, 502);
  const html = await response.text();
  assert.match(html, /Your change is saved: Changed the greeting\. Go back and press Build to publish it\./);
  assert.equal(html.match(/<h1>/g)?.length, 1);
});

// A build box whose accessibility checker reports `violations`.
function checkedBuilder(violations: unknown[]) {
  const { store } = memoryStore();
  builder.store = () => store;
  builder.box = (): BuildBox => ({
    clone: async () => {},
    run: async (argv) => {
      if (argv[0] === "node") return { exitCode: 0, stdout: JSON.stringify({ pages: 2, checked: 2, violations }), stderr: "" };
      return { exitCode: 0, stdout: argv[0] === "git" ? "abc1234def\n" : "", stderr: "" };
    },
    list: async () => [{ path: "index.html", size: 1200 }],
    read: async () => streamOf("<h1>Potato</h1>"),
  });
}

test("a build reports that every page passes the accessibility check", async () => {
  checkedBuilder([]);
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const html = await (await owner.build("potato")).text();
  assert.match(html, /<h2>Accessibility \(WCAG 2\.1 AA\)<\/h2>\n<p><strong>All 2 pages pass\.<\/strong><\/p>/);
});

test("a build lists accessibility problems in plain words, safely escaped, and still publishes for now", async () => {
  checkedBuilder([{ page: "/about/", rule: "image-alt", impact: "critical", help: "Images must have alternative text", nodes: 3, example: "img<script>", summary: "" }]);
  const owner = await signedIn(buildableArtifacts());
  await owner.create("Potato");
  const html = await (await owner.build("potato")).text();
  assert.match(html, /1 problem on 2 pages:/);
  assert.match(html, /<li><strong>Images must have alternative text<\/strong> on <code>\/about\/<\/code> \(3 places\), at <code>img&#60;script&#62;<\/code><\/li>/);
  assert.match(html, /Live at/);
});
