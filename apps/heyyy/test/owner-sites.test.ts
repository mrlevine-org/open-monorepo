import { askOf } from "../src/requests.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { BuildBox } from "../src/build.ts";
import type { Brain, EditBox, ToolCall } from "../src/change.ts";
import { GitHubError, type IssueFiler, type NewIssue } from "../src/github.ts";
import worker, { builder, issues, texting } from "../src/index.ts";
import { slugify } from "../src/owner-sites.ts";
import { FIRST_DRAFT } from "../src/quiz.ts";
import { agents } from "../src/boilerplate.ts";
import { transport, type Artifacts } from "../src/sites.ts";
import { memoryStore, streamOf, testEnv, testMailer } from "./fakes.ts";
import type { PhotoStore } from "../src/photos.ts";

const realPush = transport.push;
const realBox = builder.box;
const realStore = builder.store;
const realEditor = builder.editor;
const realBrain = builder.brain;
const realQuizBrain = builder.quizBrain;
const realSplitBrain = builder.splitBrain;
const realFiler = issues.filer;
const realPhotos = builder.photos;
const realGuard = builder.guard;
const realTexter = texting.texter;
afterEach(() => {
  builder.guard = realGuard;
  texting.texter = realTexter;
  builder.photos = realPhotos;
  issues.filer = realFiler;
  builder.quizBrain = realQuizBrain;
  builder.splitBrain = realSplitBrain;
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

// Answers to the first three questions, for tests that skip to the name.
const STARTED = ["Selling potatoes", "Neighbours", "Order a sack"];

// A Sandbox that clones and does nothing else, for a first draft no test is looking at.
const quietBox: EditBox = {
  clone: async () => {},
  run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
  list: async () => [],
  read: async () => streamOf(""),
  write: async () => {},
  push: async () => {},
};

// A signed-in owner, through the real email sign-in. `follow` opens where a 303 points, with its banner cookie, like a browser.
async function signedIn(artifacts: Artifacts) {
  transport.push = async () => {};
  // The AI has nothing to say unless a test scripts it, so the quiz shows its fixed options.
  builder.quizBrain = () => ({ options: async () => null });
  // Requests stay one part unless a test splits them (#175).
  builder.splitBrain = () => ({ parts: async () => null });
  // Photos pass the face and name check unless a test says otherwise (#633).
  builder.guard = () => async () => ({ ok: true });
  if (builder.photos === realPhotos) fakePhotos();
  const { mailer, sent } = testMailer();
  const env = testEnv({ ARTIFACTS: artifacts, EMAIL: mailer });
  const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`https://heyyy.website${path}`, init), env);
  const post = (path: string, fields: Record<string, string>, cookie = "") =>
    call(path, { method: "POST", body: new URLSearchParams(fields), headers: cookie ? { cookie } : {} });

  const signIn = (await post("/auth/email", { email: "owner@example.com" })).headers.get("set-cookie")!.match(/heyyy_signin=[^;]*/)![0];
  const code = sent[0].text.match(/\b(\d{6})\b/)![1];
  const session = (await post("/auth/email/verify", { email: "owner@example.com", code }, signIn)).headers.get("set-cookie")!.match(/heyyy_session=([^;]*)/)![1];
  const cookie = `heyyy_session=${session}`;
  const get = (path: string, extra = "") => call(path, { headers: { cookie: extra ? `${cookie}; ${extra}` : cookie } });
  const follow = async (response: Response) => {
    assert.equal(response.status, 303);
    let next = response;
    while (next.status === 303) {
      const flash = next.headers.get("set-cookie")?.match(/heyyy_flash=[^;]*/)?.[0] ?? "";
      next = await get(next.headers.get("location")!, flash);
    }
    return next;
  };
  return {
    env,
    sent,
    cookie,
    get,
    post,
    follow,
    home: async () => (await get("/")).text(),
    // Most tests are about what comes after the start quiz, so `create` answers it and sends `title` as the name.
    // The first draft runs at once in tests; here it quietly misses, and its request is cleared, so each test
    // starts from a plain site.
    create: async (title: string) => {
      await env.DB.prepare("INSERT OR REPLACE INTO new_sites (owner_id, answers, updated_at) SELECT id, ?, 0 FROM owners").bind(JSON.stringify(STARTED)).run();
      const saved = { editor: builder.editor, brain: builder.brain };
      builder.editor = () => quietBox;
      builder.brain = () => ({ next: async () => ({ content: null, tool_calls: [callOf("cannot_do", { reason: "Not in tests." })] }) });
      try {
        const response = await post("/new", { question: "3", other: title }, cookie);
        await env.DB.prepare("DELETE FROM requests").bind().run();
        return response;
      } finally {
        builder.editor = saved.editor;
        builder.brain = saved.brain;
      }
    },
    answer: (question: number, fields: Record<string, string>) => post("/new", { question: String(question), ...fields }, cookie),
    ask: (name: string, request: string) => post(`/sites/${name}/change`, { other: request }, cookie),
  };
}

test("names become short site names", () => {
  assert.equal(slugify("Grandma's Bakery!"), "grandmas-bakery");
  assert.equal(slugify("  Café   Olé  "), "cafe-ole");
  assert.equal(slugify("A"), "site-a");
  assert.equal(slugify("!!!"), "site-new");
  assert.ok(slugify("x".repeat(200)).length <= 50);
});

test("a new owner starts with question 1 of 4 as a click quiz, with nothing to type", async () => {
  const owner = await signedIn(fakeArtifacts().artifacts);
  const home = await owner.get("/");
  assert.equal(home.headers.get("location"), "/new");
  const html = await (await owner.get("/new")).text();
  assert.match(html, /<h1>Hey! Let's make your site\.<\/h1>/);
  assert.match(html, /<form method="post" action="\/new" class="quiz">/);
  assert.match(html, /<legend><span class="step">1 of 4<\/span> What&#39;s your site for\?<\/legend>/);
  assert.equal(html.match(/<input type="radio" name="choice"/g)?.length, 4);
  assert.match(html, /<span class="option-label">Telling people about my business<\/span> <span class="tag">Recommended<\/span>/);
  assert.match(html, /<button type="submit">Send<\/button>/);
  assert.doesNotMatch(html, /required/);
  assert.match(html, /<button type="submit" class="quiet">Sign out<\/button>/);
});

test("four answers make the site with its brief in the first commit, then build its first draft", async () => {
  const { builds } = fakeBuilder();
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  let firstBrief = "";
  transport.push = async ({ fs, dir }) => {
    firstBrief = (await fs.promises.readFile(`${dir}/AGENTS.md`, "utf8")) as string;
  };
  await owner.get("/new");
  await owner.answer(0, { choice: "Showing my work or hobby" });
  await owner.get("/new");
  // Who visits takes several: the pick and what's typed both count.
  await owner.answer(1, { choice: "Customers nearby", other: "  Neighbours on   my street " });
  await owner.get("/new");
  await owner.answer(2, { choice: "Get in touch with me" });
  const naming = await (await owner.get("/new")).text();
  assert.match(naming, /<span class="step">4 of 4<\/span> What&#39;s it called\?/);
  assert.match(naming, /name="other" type="text" maxlength="80" placeholder="Type a name"/);
  assert.deepEqual(created, [], "no site until it has a name");

  const { pushes, files } = fakeChanger([
    { calls: [callOf("write_file", { path: "content/_index.md", contents: "Photos of what I grow, for my neighbours.\n" })] },
    { calls: [callOf("done", { summary: "Wrote a home page about your garden.", commit: "feat: write the first draft of the home page" })] },
  ]);
  const last = await owner.answer(3, { choice: "Grandma's Garden" });
  assert.match(last.headers.get("location")!, /^\/sites\/grandmas-garden\/requests\/[0-9a-f-]{36}$/);
  assert.deepEqual(created, ["grandmas-garden"]);
  assert.match(firstBrief, /^# Grandma's Garden\n\n## About\n\n- For: Showing my work or hobby\n- Visitors: Customers nearby, Neighbours on my street\n- Visitors should: Get in touch with me\n\n## Rules\n/);
  // The draft was committed and put live.
  assert.equal(pushes.length, 1);
  assert.match(files.get("/workspace/site/content/_index.md")!, /for my neighbours/);
  assert.deepEqual(builds, ["grandmas-garden"]);
  const html = await (await owner.follow(last)).text();
  assert.match(html, /<h1>Grandma&#39;s Garden<\/h1>/);
  assert.match(html, /<strong>Done!<\/strong> Wrote a home page about your garden\./);
  assert.match(html, /<legend>What&#39;s next for Grandma&#39;s Garden\?<\/legend>/);
  // Answering made no requests; the draft is the one heyyy made for the owner. The answers are kept for next time.
  const rows = await owner.env.DB.prepare("SELECT request, outcome FROM requests").bind().all<{ request: string; outcome: string }>();
  assert.deepEqual(rows.results.map((row) => ({ ...row })), [{ request: FIRST_DRAFT, outcome: "done" }]);
  assert.equal((await owner.env.DB.prepare("SELECT COUNT(*) AS n FROM new_sites").bind().first<{ n: number }>())!.n, 0);
  const kept = await owner.env.DB.prepare("SELECT answers FROM quizzes WHERE site_name = 'grandmas-garden'").bind().first<{ answers: string }>();
  assert.deepEqual(JSON.parse(kept!.answers), ["Showing my work or hobby", "Customers nearby, Neighbours on my street", "Get in touch with me"]);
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
  assert.match(html, /<form method="post" action="\/sites\/potato\/change" class="quiz">/);
  assert.match(html, /<legend>What&#39;s next for Potato\?<\/legend>/);
  assert.match(html, /<button type="submit">Send<\/button>/);
  // No plumbing for owners (heyyy ADR 0010).
  assert.doesNotMatch(html, /Build|commit|<code>|bytes/);
  // One site: no list of sites to go back to, but a way to make another (#220); no banner without a request.
  assert.doesNotMatch(html, /All your sites|class="banner"/);
  assert.match(html, /<p><a href="\/new">Make another site<\/a><\/p>/);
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
  assert.match(home, /<a class="button" href="\/new">Make another site<\/a>/);
  assert.match(await (await owner.get("/sites/bakery")).text(), /<p><a href="\/">All your sites<\/a> · <a href="\/new">Make another site<\/a><\/p>/);
});

test("at the site limit, a site page offers no way to make another", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  await owner.create("Bakery");
  await owner.create("Garden");
  const html = await (await owner.get("/sites/garden")).text();
  assert.match(html, /<a href="\/">All your sites<\/a>/);
  assert.doesNotMatch(html, /Make another site/);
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
  assert.equal(fourth.headers.get("location"), "/");
  assert.equal((await owner.get("/new")).headers.get("location"), "/");
  assert.equal(created.length, 3);
  assert.doesNotMatch(await owner.home(), /Make another site/);
});

test("an empty name gets a clear message", async () => {
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  const response = await owner.create("   ");
  assert.equal(response.status, 400);
  assert.match(await response.text(), /role="alert"><strong>Pick a name, or type your own\./);
  assert.equal(created.length, 0);
});

test("making a site or opening a site page needs signing in", async () => {
  const { artifacts, created } = fakeArtifacts();
  const owner = await signedIn(artifacts);
  assert.equal((await owner.post("/new", { question: "0", other: "Sneaky" })).headers.get("location"), "/");
  assert.equal((await worker.fetch(new Request("https://heyyy.website/new"), owner.env)).headers.get("location"), "/");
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
  // Asking opens the request's waiting page; it's finished already here, so that goes on to the site page.
  const waiting = response.headers.get("location")!;
  assert.match(waiting, /^\/sites\/potato\/requests\/[0-9a-f-]{36}$/);
  assert.equal(files.get("/workspace/site/content/_index.md"), "Hello!\n");
  assert.equal(pushes.length, 1);
  const finished = await owner.get(waiting);
  assert.equal(finished.status, 303);
  assert.equal(finished.headers.get("location"), `/sites/potato?request=${waiting.split("/").pop()}`);
  const html = await (await owner.follow(response)).text();
  assert.match(html, /<p><strong>Done!<\/strong> Changed the greeting to Hello\.<\/p><p><a href="https:\/\/potato\.heyyy\.website\/" target="_blank" rel="noopener">See it live/);
  // Without the request in the address, the site page is plain.
  assert.doesNotMatch(await (await owner.get("/sites/potato")).text(), /class="banner"/);
  // The request is kept, with its outcome.
  const row = await owner.env.DB.prepare("SELECT request, step, outcome, message FROM requests").bind().first<Record<string, string>>();
  assert.deepEqual({ ...row }, { request: "Say Hello", step: "finished", outcome: "done", message: "Changed the greeting to Hello." });
});

test("the waiting page shows the current step, and its JSON says when to move on", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const ownerRow = await owner.env.DB.prepare("SELECT owner_id FROM sites WHERE name = 'potato'").bind().first<{ owner_id: string }>();
  const { startRequest, setStep, finishRequest } = await import("../src/requests.ts");
  const id = await startRequest(owner.env.DB, "potato", ownerRow!.owner_id, "Add our hours");
  await setStep(owner.env.DB, id, "checking");
  const page = await owner.get(`/sites/potato/requests/${id}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.equal(html.match(/<h1>/g)?.length, 1);
  assert.match(html, /<h1>Working on it<\/h1>/);
  assert.match(html, /You asked: “Add our hours”/);
  // All four steps, in order: two done, one now, one next, each saying its state to a screen reader.
  assert.match(
    html,
    /<ol class="steps" id="steps">\n<li data-step="reading" class="done"><span class="mark" aria-hidden="true">✓<\/span> Reading your site<span class="state visually-hidden">, done<\/span><\/li>\n<li data-step="changing" class="done">.*Making the change.*, done.*<\/li>\n<li data-step="checking" class="now" aria-current="step"><span class="mark" aria-hidden="true">●<\/span> Checking everyone can read it<span class="state visually-hidden">, happening now<\/span><\/li>\n<li data-step="publishing" class="next"><span class="mark" aria-hidden="true">○<\/span> Putting it live<span class="state visually-hidden"><\/span><\/li>\n<\/ol>/,
  );
  // The current step is announced once, from a live region.
  assert.match(html, /<p class="visually-hidden" role="status" aria-live="polite" id="step">Checking everyone can read it…<\/p>/);
  assert.match(html, /<noscript><meta http-equiv="refresh" content="5"><\/noscript>/);
  const running = await (await owner.get(`/sites/potato/requests/${id}.json`)).json();
  assert.deepEqual(running, { finished: false, step: "checking", label: "Checking everyone can read it", part: null, next: `/sites/potato?request=${id}` });
  await finishRequest(owner.env.DB, id, "miss", "It can't do that yet.");
  const done = (await (await owner.get(`/sites/potato/requests/${id}.json`)).json()) as { finished: boolean };
  assert.equal(done.finished, true);
});

test("a site runs one request at a time: the page shows the running one, and a second ask goes to its waiting page", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const ownerRow = await owner.env.DB.prepare("SELECT owner_id FROM sites WHERE name = 'potato'").bind().first<{ owner_id: string }>();
  const { startRequest, finishRequest } = await import("../src/requests.ts");
  const id = await startRequest(owner.env.DB, "potato", ownerRow!.owner_id, "Add our hours");
  const page = await (await owner.get("/sites/potato")).text();
  assert.match(page, /<h2>heyyy is working on “Add our hours”<\/h2>/);
  assert.match(page, new RegExp(`<a href="/sites/potato/requests/${id}">Watch it work</a>`));
  assert.doesNotMatch(page, /What&#39;s next for/);
  // A request sent anyway makes no new row; it lands on the running one's waiting page.
  const second = await owner.ask("potato", "Add a menu");
  assert.equal(second.headers.get("location"), `/sites/potato/requests/${id}`);
  assert.equal((await owner.env.DB.prepare("SELECT COUNT(*) AS n FROM requests WHERE site_name = 'potato'").bind().first<{ n: number }>())!.n, 1);
  // Once it finishes, the quiz is back.
  await finishRequest(owner.env.DB, id, "done", "Added hours.");
  const after = await (await owner.get("/sites/potato")).text();
  assert.match(after, /What&#39;s next for/);
  assert.doesNotMatch(after, /Watch it work/);
});

test("a request that died with its Workflow no longer blocks the site", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const ownerRow = await owner.env.DB.prepare("SELECT owner_id FROM sites WHERE name = 'potato'").bind().first<{ owner_id: string }>();
  const { startRequest, STALE_MS } = await import("../src/requests.ts");
  await startRequest(owner.env.DB, "potato", ownerRow!.owner_id, "Old one", Date.now() - STALE_MS - 1000);
  assert.match(await (await owner.get("/sites/potato")).text(), /What&#39;s next for/);
});

test("a first draft's wait says heyyy is making the site, with no prompt the owner never typed and no link away", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const ownerRow = await owner.env.DB.prepare("SELECT owner_id FROM sites WHERE name = 'potato'").bind().first<{ owner_id: string }>();
  const { startRequest } = await import("../src/requests.ts");
  const id = await startRequest(owner.env.DB, "potato", ownerRow!.owner_id, FIRST_DRAFT);
  const html = await (await owner.get(`/sites/potato/requests/${id}`)).text();
  assert.match(html, /<title>Making your site/);
  assert.match(html, /<h1>Making your site<\/h1>\n<p class="muted">heyyy is writing your first draft from your answers\.<\/p>/);
  assert.match(html, /Stay and watch it come together\./);
  assert.doesNotMatch(html, /You asked|Back to your site|close this page/);
  // The current step's mark moves, except for people who asked for less motion.
  assert.match(html, /\.steps \.now \.mark::after \{[^}]*animation: heyyy-spin/);
  assert.match(html, /@media \(prefers-reduced-motion: reduce\) \{ \.steps \.now \.mark::after \{ animation: none;/);
});

test("a request page or its banner is only for the owner who asked", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const { startRequest, finishRequest } = await import("../src/requests.ts");
  await owner.env.DB.prepare("INSERT INTO owners (id, email, created_at) VALUES ('other', 'other@example.com', 0)").bind().run();
  const id = await startRequest(owner.env.DB, "potato", "other", "Sneaky");
  await finishRequest(owner.env.DB, id, "done", "Secret summary");
  assert.equal((await owner.get(`/sites/potato/requests/${id}`)).status, 404);
  assert.equal((await owner.get(`/sites/potato/requests/${id}.json`)).status, 404);
  assert.doesNotMatch(await (await owner.get(`/sites/potato?request=${id}`)).text(), /Secret summary/);
});

test("a request whose background run died shows as an error after ten minutes", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const ownerRow = await owner.env.DB.prepare("SELECT owner_id FROM sites WHERE name = 'potato'").bind().first<{ owner_id: string }>();
  const { startRequest } = await import("../src/requests.ts");
  const id = await startRequest(owner.env.DB, "potato", ownerRow!.owner_id, "Old one", Date.now() - 11 * 60 * 1000);
  const html = await (await owner.follow(await owner.get(`/sites/potato/requests/${id}`))).text();
  assert.match(html, /That didn't work\.<\/strong> heyyy stopped partway through\. Please try again\./);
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
  assert.match(html, /Pick an idea, or type the change you&#39;d like\./);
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
  // A new site's first publish (its quiet first draft missed, so the starting site goes live).
  await owner.create("Potato");
  assert.deepEqual(builds, ["potato", "potato"]);
});

test("a publish that keeps failing stops after the retry", async () => {
  const { builds } = fakeBuilder({ failures: 5 });
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  assert.equal(builds.length, 2);
  const html = await (await owner.follow(await owner.post("/sites/potato/publish", {}, owner.cookie))).text();
  assert.match(html, /heyyy still couldn&#39;t put it online\./);
  assert.equal(builds.length, 4);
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

test("until the AI has given ideas, the request quiz offers heyyy's own, the first recommended", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const html = await (await owner.get("/sites/potato")).text();
  assert.match(html, /<input type="radio" name="choice" value="Make the welcome friendlier"><span class="number" aria-hidden="true">1\.<\/span><span><span class="option-label">Make the welcome friendlier<\/span> <span class="tag">Recommended<\/span>/);
  assert.equal(html.match(/<input type="radio" name="choice"/g)?.length, 3);
  assert.match(html, /<label for="quiz-other" class="option-label">Other<\/label>\n<input id="quiz-other" name="other" type="text" maxlength="1000" placeholder="Type any change"/);
  assert.doesNotMatch(html, /Recent changes|class="chips"/);
});

test("picking an idea asks for it, the same as typing it", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  fakeChanger([{ calls: [callOf("write_file", { path: "content/_index.md", contents: "Hi!" })] }, { calls: [callOf("done", { summary: "Made it friendlier." })] }]);
  await owner.post("/sites/potato/change", { choice: "Make the welcome friendlier", other: "" }, owner.cookie);
  const row = await owner.env.DB.prepare("SELECT request FROM requests").bind().first<{ request: string }>();
  assert.equal(row!.request, "Make the welcome friendlier");
  const empty = await (await owner.follow(await owner.post("/sites/potato/change", { other: " " }, owner.cookie))).text();
  assert.match(empty, /Pick an idea, or type the change you&#39;d like\./);
});

test("each change is listed under Recent changes, and its ideas become the options and the brief's Ideas", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const ideas = [
    { label: "Add a page about our potatoes", description: "Tell visitors what you grow.", recommended: false },
    { label: "Add how to order", description: "Say how to get a sack.", recommended: true },
    { label: "Make the title bigger", description: "Easier to read on a phone.", recommended: false },
  ];
  let files = new Map<string, string>();
  for (const summary of ["Changed the title to Hello.", "Made the welcome text grey."]) {
    ({ files } = fakeChanger([{ calls: [callOf("write_file", { path: "content/_index.md", contents: summary })] }, { calls: [callOf("done", { summary, ideas })] }]));
    files.set("/workspace/site/AGENTS.md", agents("Potato"));
    await owner.ask("potato", "do it");
  }
  const html = await (await owner.get("/sites/potato")).text();
  // Commit lines without their type (ADR 0015); these done calls gave none, so heyyy made them from the summaries.
  assert.match(html, /<h2>Recent changes<\/h2>\n<ul>\n<li>Made the welcome text grey <span class="muted">just now<\/span><\/li>\n<li>Changed the title to Hello <span class="muted">just now<\/span><\/li>/);
  // The recommended idea comes first.
  assert.match(html, /value="Add how to order"><span class="number" aria-hidden="true">1\.<\/span><span><span class="option-label">Add how to order<\/span> <span class="tag">Recommended<\/span><span class="option-description">Say how to get a sack\.<\/span>/);
  assert.match(html, /value="Make the title bigger"/);
  assert.doesNotMatch(html, /Make the welcome friendlier/);
  // The same ideas are in the brief, committed with the change.
  assert.match(files.get("/workspace/site/AGENTS.md")!, /## Ideas\n\n- Add how to order: Say how to get a sack\.\n- Add a page about our potatoes: Tell visitors what you grow\.\n- Make the title bigger: Easier to read on a phone\.\n\n## Up next/);
  const rows = await owner.env.DB.prepare("SELECT request, commit_sha FROM changes").bind().all<{ request: string; commit_sha: string }>();
  assert.deepEqual({ ...rows.results[0] }, { request: "do it", commit_sha: "abc1234def" });
});

test("a change with no usable ideas keeps the last ones", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const ideas = [
    { label: "Add how to order", description: "", recommended: true },
    { label: "Add a menu", description: "", recommended: false },
  ];
  fakeChanger([{ calls: [callOf("write_file", { path: "content/_index.md", contents: "a" })] }, { calls: [callOf("done", { summary: "One.", ideas })] }]);
  await owner.ask("potato", "one");
  fakeChanger([{ calls: [callOf("write_file", { path: "content/_index.md", contents: "b" })] }, { calls: [callOf("done", { summary: "Two.", ideas: "none" })] }]);
  await owner.ask("potato", "two");
  assert.match(await (await owner.get("/sites/potato")).text(), /value="Add how to order"/);
});

test("a miss isn't listed as a change", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  fakeChanger([{ calls: [callOf("cannot_do", { reason: "Can't." })] }]);
  await owner.ask("potato", "Add a checkout");
  assert.doesNotMatch(await (await owner.get("/sites/potato")).text(), /Recent changes/);
});

test("a request is changing while the AI works, then publishing, then finished", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const seen: string[] = [];
  const stepNow = async () => (await owner.env.DB.prepare("SELECT step FROM requests").bind().first<{ step: string }>())!.step;
  fakeChanger([]);
  const turns = [
    { calls: [callOf("write_file", { path: "content/_index.md", contents: "Hi\n" })] },
    { calls: [callOf("done", { summary: "Said hi." })] },
  ];
  builder.brain = (): Brain => ({
    next: async () => {
      seen.push(await stepNow());
      return { content: null, tool_calls: turns.shift()?.calls ?? [] };
    },
  });
  const realBuild = builder.box;
  builder.box = (env, name) => {
    const box = realBuild(env, name);
    return { ...box, clone: async (...args) => (seen.push(await stepNow()), box.clone(...args)) };
  };
  await owner.ask("potato", "Say hi");
  seen.push(await stepNow());
  assert.deepEqual(seen, ["changing", "changing", "publishing", "finished"]);
});

// The start quiz (#169, #199, ADRs 0011, 0014 and 0016).

test("the AI writes each question's options once, from earlier answers, and suggests names last", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  const asked: { ask: string; hint?: string; earlier: string[] }[] = [];
  builder.quizBrain = () => ({
    options: async (question, context) => {
      asked.push({ ask: question.ask, hint: question.hint, earlier: context.earlier.map((e) => e.answer) });
      return [
        { label: "Bake sale news", description: "Dates and what's on the table.", recommended: false },
        { label: "Selling potatoes", description: "What you grow and how to buy it.", recommended: true },
      ];
    },
  });
  // The first question is always heyyy's own options: the AI has nothing to go on yet.
  const first = await (await owner.get("/new")).text();
  assert.match(first, /<span class="option-label">Telling people about my business<\/span> <span class="tag">Recommended<\/span>/);
  assert.equal(asked.length, 0);
  await owner.answer(0, { choice: "Selling potatoes" });
  const second = await (await owner.get("/new")).text();
  // The recommended one comes first.
  assert.match(second, /value="Selling potatoes"><span class="number" aria-hidden="true">1\.<\/span><span><span class="option-label">Selling potatoes<\/span> <span class="tag">Recommended<\/span>/);
  await owner.get("/new");
  assert.equal(asked.length, 1, "a reload shows the same options without asking the AI again");
  for (const [i, answer] of ["Neighbours", "Order a sack"].entries()) {
    await owner.answer(i + 1, { choice: answer });
    await owner.get("/new");
  }
  assert.deepEqual(asked.map((a) => a.ask), ["Who visits it?", "What should visitors do there?", "What's it called?"]);
  assert.deepEqual(asked[2].earlier, ["Selling potatoes", "Neighbours", "Order a sack"]);
  assert.match(asked[2].hint!, /Suggest names/);
});

test("if the first draft misses, the starting site still goes live and the owner can ask", async () => {
  const { builds } = fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.env.DB.prepare("INSERT INTO new_sites (owner_id, answers, updated_at) SELECT id, ?, 0 FROM owners").bind(JSON.stringify(STARTED)).run();
  fakeChanger([{ calls: [callOf("cannot_do", { reason: "heyyy couldn't tell what to write." })] }]);
  const html = await (await owner.follow(await owner.answer(3, { other: "Potato" }))).text();
  assert.match(html, /<strong>heyyy can't do that yet\.<\/strong> heyyy couldn&#39;t tell what to write\./);
  assert.match(html, /<legend>What&#39;s next for Potato\?<\/legend>/);
  assert.deepEqual(builds, ["potato"]);
});

test("who visits takes several answers, as checkboxes, and they all go in the brief", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  let firstBrief = "";
  transport.push = async ({ fs, dir }) => {
    firstBrief = (await fs.promises.readFile(`${dir}/AGENTS.md`, "utf8")) as string;
  };
  await owner.get("/new");
  await owner.answer(0, { choice: "Showing my work or hobby" });
  const second = await (await owner.get("/new")).text();
  assert.match(second, /<legend><span class="step">2 of 4<\/span> Who visits it\? <span class="pick-any">Pick all that fit\.<\/span><\/legend>/);
  assert.equal(second.match(/<input type="checkbox" name="choice"/g)?.length, 4);
  assert.doesNotMatch(second, /<input type="radio"/);
  const empty = await owner.answer(1, {});
  assert.match(await empty.text(), /Pick at least one, or type your own\./);
  const picks = new URLSearchParams([["question", "1"], ["choice", "Customers nearby"], ["choice", "Family and friends"], ["other", "Neighbours"]]);
  await worker.fetch(new Request("https://heyyy.website/new", { method: "POST", body: picks, headers: { cookie: owner.cookie } }), owner.env);
  // The other questions are still one answer.
  assert.match(await (await owner.get("/new")).text(), /3 of 4[\s\S]*<input type="radio"/);
  await owner.answer(2, { choice: "Get in touch with me" });
  await owner.get("/new");
  fakeChanger([{ calls: [callOf("cannot_do", { reason: "Not now." })] }]);
  await owner.answer(3, { other: "Potato" });
  assert.match(firstBrief, /- Visitors: Customers nearby, Family and friends, Neighbours\n/);
});

test("the quiz asks again when nothing is picked, and ignores an old tab's answer", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.get("/new");
  const empty = await owner.answer(0, { other: "   " });
  assert.equal(empty.status, 400);
  const html = await empty.text();
  assert.match(html, /role="alert"><strong>Pick an answer, or type your own\./);
  assert.match(html, /1 of 4/);
  await owner.answer(0, { choice: "Something" });
  // A second tab still on question 1.
  await owner.answer(0, { choice: "Something else" });
  assert.match(await (await owner.get("/new")).text(), /2 of 4/);
});

test("the owner's other sites help the AI guess", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  let seen: unknown;
  builder.quizBrain = () => ({
    options: async (_question, context) => {
      seen = context.otherSites;
      return null;
    },
  });
  await owner.get("/new");
  await owner.answer(0, { choice: "Something" });
  await owner.get("/new");
  assert.deepEqual(seen, [{ title: "Potato", answers: STARTED }]);
});

// No dead ends (#228): whatever an owner taps or types, the page that comes back says what to do next.
const BACK = /<h1>We can't find that page<\/h1>[\s\S]*<a class="button" href="\/">Go to heyyy<\/a>/;

test("a wrong address, a missing site, or someone else's site lands on a page that leads back", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const lost = [
    await owner.get("/nope"),
    await owner.get("/sites/missing"),
    await owner.get("/sites/potato/requests/00000000-0000-0000-0000-000000000000"),
    await owner.post("/nope", {}, owner.cookie),
    await owner.ask("missing", "Add a menu"),
    await owner.post("/sites/missing/publish", {}, owner.cookie),
    await owner.get("/auth/email"),
  ];
  for (const response of lost) {
    assert.equal(response.status, 404);
    assert.match(await response.text(), BACK);
  }
  // A method nothing uses gets the same page.
  const put = await worker.fetch(new Request("https://heyyy.website/", { method: "PUT" }), owner.env);
  assert.equal(put.status, 405);
  assert.match(await put.text(), BACK);
});

test("every sign-in screen, opened while signed in, goes straight to the owner's sites", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const screens = [
    await owner.get("/auth/email/verify?token=old-emailed-link"),
    await owner.post("/auth/email/verify", { token: "old-emailed-link" }, owner.cookie),
    await owner.post("/auth/email", { email: "owner@example.com" }, owner.cookie),
  ];
  for (const response of screens) {
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/");
  }
  // And "/" goes on to the site itself.
  assert.equal((await owner.get("/")).headers.get("location"), "/sites/potato");
});

test("signed out, every page of an owner's goes to the sign-in page", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const signedOut = (path: string, method = "GET") => worker.fetch(new Request(`https://heyyy.website${path}`, { method, body: method === "POST" ? new URLSearchParams({ other: "x" }) : undefined }), owner.env);
  for (const response of [
    await signedOut("/sites/potato"),
    await signedOut("/new"),
    await signedOut("/new", "POST"),
    await signedOut("/sites/potato/change", "POST"),
    await signedOut("/sites/potato/publish", "POST"),
    await signedOut("/sites/potato/requests/00000000-0000-0000-0000-000000000000"),
  ]) {
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/");
  }
  assert.match(await (await signedOut("/")).text(), /Email me a sign-in code/);
});

test("at 3 sites, /new goes back to the list instead of a quiz", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  await owner.create("Bakery");
  await owner.create("Garden");
  for (const response of [await owner.get("/new"), await owner.answer(0, { other: "A cafe" })]) {
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/");
  }
  assert.match(await owner.home(), /<h1>Your sites<\/h1>/);
});

// One thing per change (#175, ADR 0012).
test("a request for two things becomes two changes, each live as it finishes", async () => {
  const { builds } = fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const before = builds.length;
  const split: string[] = [];
  builder.splitBrain = () => ({
    parts: async (request: string) => {
      split.push(request);
      return ["Add an About page", "Make the colors warmer"];
    },
  });
  const { pushes, files } = fakeChanger([
    { calls: [callOf("write_file", { path: "content/about.md", contents: "# About\n" })] },
    { calls: [callOf("done", { summary: "Added an About page.", commit: "feat: add an about page" })] },
    { calls: [callOf("write_file", { path: "assets/css/extended/colors.css", contents: "body{}\n" })] },
    { calls: [callOf("done", { summary: "Made the colors warmer.", commit: "style: make the colors warmer" })] },
  ]);
  const response = await owner.ask("potato", "Add an About page and make the colors warmer");
  assert.deepEqual(split, ["Add an About page and make the colors warmer"]);
  assert.equal(files.get("/workspace/site/content/about.md"), "# About\n");
  assert.equal(files.get("/workspace/site/assets/css/extended/colors.css"), "body{}\n");
  // Two commits pushed, and the site built and went live after each one.
  assert.equal(pushes.length, 2);
  assert.equal(builds.length - before, 2);
  const rows = await owner.env.DB.prepare("SELECT request, summary, subject FROM changes WHERE site_name = 'potato' ORDER BY id").bind().all<Record<string, string>>();
  assert.deepEqual(
    rows.results.map((row) => ({ ...row })),
    [
      { request: "Add an About page", summary: "Added an About page.", subject: "feat: add an about page" },
      { request: "Make the colors warmer", summary: "Made the colors warmer.", subject: "style: make the colors warmer" },
    ],
  );
  const html = await (await owner.follow(response)).text();
  assert.match(html, /<p><strong>Done!<\/strong> All 2 changes are live\.<\/p><ul><li>Added an About page\.<\/li><li>Made the colors warmer\.<\/li><\/ul><p><a href="https:\/\/potato\.heyyy\.website\/"/);
});

test("a part heyyy can't do is skipped, and the rest still goes live", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  builder.splitBrain = () => ({ parts: async () => ["Add a photo of the shop", "Make the colors warmer"] });
  const { pushes } = fakeChanger([
    { calls: [callOf("cannot_do", { reason: "heyyy can't add pictures yet." })] },
    { calls: [callOf("write_file", { path: "assets/css/extended/colors.css", contents: "body{}\n" })] },
    { calls: [callOf("done", { summary: "Made the colors warmer.", commit: "style: make the colors warmer" })] },
  ]);
  const html = await (await owner.follow(await owner.ask("potato", "Add a photo of the shop and make the colors warmer"))).text();
  assert.equal(pushes.length, 1);
  assert.match(
    html,
    /<p><strong>Done!<\/strong> 1 of 2 changes are live\.<\/p><ul><li>Made the colors warmer\.<\/li><\/ul><p>heyyy couldn&#39;t do “Add a photo of the shop”: heyyy can&#39;t add pictures yet\.<\/p>/,
  );
});

test("what heyyy can't do is saved as a miss, each part on its own, but heyyy's own errors aren't", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const saved = async () => (await owner.env.DB.prepare("SELECT site_name, part, reason FROM misses ORDER BY id").bind().all<Record<string, string>>()).results.map((row) => ({ ...row }));
  fakeChanger([{ calls: [callOf("cannot_do", { reason: "heyyy can't add pictures yet." })] }]);
  await owner.follow(await owner.ask("potato", "Add a photo of the shop"));
  assert.deepEqual(await saved(), [{ site_name: "potato", part: "Add a photo of the shop", reason: "heyyy can't add pictures yet." }]);
  builder.splitBrain = () => ({ parts: async () => ["Add a video", "Make the colors warmer"] });
  fakeChanger([
    { calls: [callOf("cannot_do", { reason: "heyyy can't add videos yet." })] },
    { calls: [callOf("write_file", { path: "assets/css/extended/colors.css", contents: "body{}\n" })] },
    { calls: [callOf("done", { summary: "Made the colors warmer.", commit: "style: make the colors warmer" })] },
  ]);
  await owner.follow(await owner.ask("potato", "Add a video and make the colors warmer"));
  assert.deepEqual((await saved()).map((row) => row.part), ["Add a photo of the shop", "Add a video"]);
  builder.splitBrain = () => ({ parts: async () => null });
  builder.editor = (): EditBox => ({ ...quietBox, clone: async () => { throw new Error("down"); } });
  await owner.follow(await owner.ask("potato", "Say hello"));
  assert.equal((await saved()).length, 2);
});

test("a tapped idea is one thing already, so it isn't split", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const split: string[] = [];
  builder.splitBrain = () => ({ parts: async (request: string) => void split.push(request) });
  fakeChanger([
    { calls: [callOf("write_file", { path: "content/about.md", contents: "# About\n" })] },
    { calls: [callOf("done", { summary: "Added an About page.", commit: "feat: add an about page" })] },
  ]);
  const html = await (await owner.follow(await owner.post("/sites/potato/change", { choice: "Add an About page" }, owner.cookie))).text();
  assert.deepEqual(split, []);
  assert.match(html, /<p><strong>Done!<\/strong> Added an About page\.<\/p>/);
});

test("parts past the first three wait in Up next, first among the options, and leave when done", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const parts = ["Add an About page", "Make the colors warmer", "Add our hours", "Add a menu", "Add a map"];
  builder.splitBrain = () => ({ parts: async () => parts });
  const step = (name: string) => [
    { calls: [callOf("write_file", { path: `content/${name}.md`, contents: `# ${name}\n` })] },
    { calls: [callOf("done", { summary: `Did ${name}.`, commit: `feat: add ${name}` })] },
  ];
  const { files } = fakeChanger([...step("one"), ...step("two"), ...step("three")]);
  files.set("/workspace/site/AGENTS.md", agents("Potato"));
  const html = await (await owner.follow(await owner.ask("potato", "Lots of things"))).text();
  assert.match(html, /All 3 changes are live\./);
  assert.match(html, /Saved in Up next, first in your list: “Add a menu”, “Add a map”\./);
  assert.match(files.get("/workspace/site/AGENTS.md")!, /## Up next\n\n- Add a menu\n- Add a map\n/);
  // The site page offers them first.
  const page = await (await owner.get("/sites/potato")).text();
  assert.match(page, /name="choice" value="Add a menu"><span class="number" aria-hidden="true">1\.<\/span><span><span class="option-label">Add a menu<\/span><span class="option-description">Up next: you asked for this earlier\./);
  assert.match(page, /name="choice" value="Add a map"><span class="number" aria-hidden="true">2\./);
  // Tapping one does it without splitting, and it leaves the list.
  const split: string[] = [];
  builder.splitBrain = () => ({ parts: async (request: string) => void split.push(request) });
  fakeChanger(step("menu"));
  await owner.follow(await owner.post("/sites/potato/change", { choice: "Add a menu" }, owner.cookie));
  assert.deepEqual(split, []);
  const after = await (await owner.get("/sites/potato")).text();
  assert.doesNotMatch(after, /value="Add a menu"/);
  assert.match(after, /value="Add a map"/);
});

// Undo (#133, ADR 0013).
function undoBox(options: { revert?: number } = {}) {
  const ran: string[] = [];
  const pushes: string[] = [];
  builder.editor = (): EditBox => ({
    clone: async () => {},
    run: async (argv) => {
      ran.push(argv.join(" "));
      if (argv.includes("revert") && argv.includes("--no-commit")) return { exitCode: options.revert ?? 0, stdout: "", stderr: "conflict" };
      if (argv.includes("diff")) return { exitCode: 1, stdout: "", stderr: "" };
      return { exitCode: 0, stdout: argv.includes("rev-parse") ? "abc1234def\n" : "", stderr: "" };
    },
    list: async () => [],
    read: async () => streamOf(""),
    write: async () => {},
    push: async (remote) => void pushes.push(remote),
  });
  return { ran, pushes };
}

async function madeChange(owner: Awaited<ReturnType<typeof signedIn>>) {
  fakeBuilder();
  await owner.create("Potato");
  fakeChanger([
    { calls: [callOf("write_file", { path: "content/about.md", contents: "# About\n" })] },
    { calls: [callOf("done", { summary: "Added an About page.", commit: "feat: add an about page" })] },
  ]);
  return (await owner.follow(await owner.ask("potato", "Add an About page"))).text();
}

test("a Done banner has an Undo button that reverts the change, rebuilds, and drops it from Recent changes", async () => {
  const owner = await signedIn(fakeArtifacts().artifacts);
  const html = await madeChange(owner);
  const id = (await owner.env.DB.prepare("SELECT id FROM changes").bind().first<{ id: number }>())!.id;
  assert.match(html, new RegExp(`<form method="post" action="/sites/potato/changes/${id}/undo"><button type="submit" class="quiet">Undo<span class="visually-hidden"> “Add an about page”</span></button></form>`));
  const { ran, pushes } = undoBox();
  const builds = fakeBuilder().builds;
  const after = await (await owner.follow(await owner.post(`/sites/potato/changes/${id}/undo`, {}, owner.cookie))).text();
  assert.match(after, /<strong>Done!<\/strong> Undid “Add an about page”\./);
  assert.ok(ran.some((line) => line.endsWith("revert --no-commit abc1234def")));
  assert.ok(ran.some((line) => line.includes("commit --quiet -m revert: add an about page")));
  assert.equal(pushes.length, 1);
  assert.equal(builds.length, 1);
  assert.doesNotMatch(after, /Recent changes/);
  // Undoing it again does nothing.
  const twice = await (await owner.follow(await owner.post(`/sites/potato/changes/${id}/undo`, {}, owner.cookie))).text();
  assert.match(twice, /That change is already undone\./);
  assert.equal(pushes.length, 1);
});

test("an undo that conflicts says so, saves nothing, and leaves the change listed", async () => {
  const owner = await signedIn(fakeArtifacts().artifacts);
  await madeChange(owner);
  const id = (await owner.env.DB.prepare("SELECT id FROM changes").bind().first<{ id: number }>())!.id;
  const { pushes } = undoBox({ revert: 1 });
  const html = await (await owner.follow(await owner.post(`/sites/potato/changes/${id}/undo`, {}, owner.cookie))).text();
  assert.match(html, /heyyy can&#39;t undo “Add an about page” by itself, because later changes build on it\./);
  assert.equal(pushes.length, 0);
  assert.match(html, /Recent changes/);
});

test("undo is refused while a request runs, and for a change on someone else's site", async () => {
  const owner = await signedIn(fakeArtifacts().artifacts);
  await madeChange(owner);
  const id = (await owner.env.DB.prepare("SELECT id FROM changes").bind().first<{ id: number }>())!.id;
  const { pushes } = undoBox();
  const ownerRow = await owner.env.DB.prepare("SELECT owner_id FROM sites WHERE name = 'potato'").bind().first<{ owner_id: string }>();
  await owner.env.DB.prepare("INSERT INTO sites (name, owner_id, title, created_at) VALUES ('other', ?, 'Other', 0)").bind(ownerRow!.owner_id).run();
  const wrongSite = await (await owner.follow(await owner.post(`/sites/other/changes/${id}/undo`, {}, owner.cookie))).text();
  assert.match(wrongSite, /That change is already undone\./);
  const { startRequest } = await import("../src/requests.ts");
  await startRequest(owner.env.DB, "potato", ownerRow!.owner_id, "Something");
  const busy = await (await owner.follow(await owner.post(`/sites/potato/changes/${id}/undo`, {}, owner.cookie))).text();
  assert.match(busy, /heyyy is working on a request for this site/);
  assert.equal(pushes.length, 0);
});

test("a request that made several changes offers an Undo for each, named", async () => {
  const owner = await signedIn(fakeArtifacts().artifacts);
  fakeBuilder();
  await owner.create("Potato");
  builder.splitBrain = () => ({ parts: async () => ["Add an About page", "Make the colors warmer"] });
  fakeChanger([
    { calls: [callOf("write_file", { path: "content/about.md", contents: "# About\n" })] },
    { calls: [callOf("done", { summary: "Added an About page.", commit: "feat: add an about page" })] },
    { calls: [callOf("write_file", { path: "assets/css/extended/colors.css", contents: "body{}\n" })] },
    { calls: [callOf("done", { summary: "Made the colors warmer.", commit: "style: make the colors warmer" })] },
  ]);
  const html = await (await owner.follow(await owner.ask("potato", "Add an About page and make the colors warmer"))).text();
  assert.match(html, /<button type="submit" class="quiet">Undo “Add an about page”<\/button>/);
  assert.match(html, /<button type="submit" class="quiet">Undo “Make the colors warmer”<\/button>/);
});

test("the site page says how many requests are left today, and a request uses one", async () => {
  const owner = await signedIn(fakeArtifacts().artifacts);
  fakeBuilder();
  await owner.create("Potato");
  assert.match(await (await owner.get("/sites/potato")).text(), /<p class="muted">5 requests left today\.<\/p>/);
  fakeChanger([{ calls: [callOf("write_file", { path: "content/_index.md", contents: "Hi" })] }, { calls: [callOf("done", { summary: "Said hi." })] }]);
  await owner.follow(await owner.ask("potato", "Say hi"));
  assert.match(await (await owner.get("/sites/potato")).text(), /4 requests left today\./);
});

test("at the cap the quiz gives way to when requests come back, and nothing runs", async () => {
  const owner = await signedIn(fakeArtifacts().artifacts);
  fakeBuilder();
  await owner.create("Potato");
  const ownerRow = await owner.env.DB.prepare("SELECT owner_id FROM sites WHERE name = 'potato'").bind().first<{ owner_id: string }>();
  for (let i = 0; i < 5; i++) {
    await owner.env.DB.prepare("INSERT INTO requests (id, site_name, owner_id, request, step, outcome, created_at) VALUES (?, 'potato', ?, 'x', 'finished', 'miss', ?)").bind(crypto.randomUUID(), ownerRow!.owner_id, Date.now()).run();
  }
  const page = await (await owner.get("/sites/potato")).text();
  assert.match(page, /<h2>That's all for today<\/h2>\n<p>You&#39;ve used all 5 of today&#39;s requests\. They come back at midnight\.<\/p>/);
  assert.doesNotMatch(page, /class="quiz"/);
  const before = (await owner.env.DB.prepare("SELECT COUNT(*) AS n FROM requests").bind().first<{ n: number }>())!.n;
  const refused = await (await owner.follow(await owner.ask("potato", "One more"))).text();
  assert.match(refused, /You&#39;ve used all 5 of today&#39;s requests\./);
  assert.equal((await owner.env.DB.prepare("SELECT COUNT(*) AS n FROM requests").bind().first<{ n: number }>())!.n, before);
});

test("the waiting page says which part is running", async () => {
  fakeBuilder();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const ownerRow = await owner.env.DB.prepare("SELECT owner_id FROM sites WHERE name = 'potato'").bind().first<{ owner_id: string }>();
  const { startRequest, setPart, setStep } = await import("../src/requests.ts");
  const id = await startRequest(owner.env.DB, "potato", ownerRow!.owner_id, "Add an About page, warmer colors and our hours");
  // Before it's split, the part line is there but hidden, for the page's script to fill in.
  assert.match(await (await owner.get(`/sites/potato/requests/${id}`)).text(), /<p class="part" id="part" role="status" hidden><\/p>/);
  await setPart(owner.env.DB, id, ["Add an About page", "Make the colors warmer", "Add our hours"], 1);
  await setStep(owner.env.DB, id, "changing");
  const html = await (await owner.get(`/sites/potato/requests/${id}`)).text();
  assert.match(html, /<p class="part" id="part" role="status">Part 2 of 3: Make the colors warmer<\/p>/);
  assert.match(html, /You asked: “Add an About page, warmer colors and our hours”/);
  const json = (await (await owner.get(`/sites/potato/requests/${id}.json`)).json()) as { part: string; step: string };
  assert.equal(json.part, "Part 2 of 3: Make the colors warmer");
  assert.equal(json.step, "changing");
});

// A fake GitHub App: it files issues numbered from 500, or refuses; `labeled` keeps the labels it was asked to add.
const labeled: string[] = [];
const commented: string[] = [];
function fakeIssues(refuse = false, refuseLabel = false, refuseComment = false) {
  const filed: NewIssue[] = [];
  labeled.length = 0;
  commented.length = 0;
  const filer: IssueFiler = {
    async file(issue) {
      if (refuse) throw new GitHubError("GitHub issue failed: 403 Resource not accessible", false);
      filed.push(issue);
      return { number: 499 + filed.length, url: `https://github.com/mrlevine-org/open-monorepo/issues/${499 + filed.length}` };
    },
    async label(issue, name) {
      if (refuseLabel) throw new GitHubError("GitHub label failed: 502", true);
      labeled.push(`#${issue} ${name}`);
    },
    async comment(issue, body) {
      if (refuseComment) throw new GitHubError("GitHub comment failed: 502", true);
      commented.push(`#${issue} ${body}`);
    },
  };
  issues.filer = () => filer;
  return filed;
}

test("with the GitHub App set up, a request is filed as a public issue without its words, and the AI never runs", async () => {
  const filed = fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  builder.brain = () => ({ next: async () => { throw new Error("the AI must not run"); } });
  const words = "Make the title bigger and <b>blue</b>, please!";
  const response = await owner.ask("potato", words);
  assert.match(response.headers.get("location")!, /^\/sites\/potato\/requests\/[0-9a-f-]{36}$/);
  const page = await (await owner.get(response.headers.get("location")!)).text();
  assert.deepEqual(filed, [{ title: "[potato] A request from the owner", body: "The owner asked heyyy for a change to this site. Their words stay in heyyy; the pull request that closes this shows the change.", labels: ["request", "site:potato"] }]);
  assert.match(page, /<h1>Working on it<\/h1>/);
  assert.match(page, /You asked: “Make the title bigger and &#60;b&#62;blue&#60;\/b&#62;, please!”/);
  assert.match(page, /<a href="https:\/\/github\.com\/mrlevine-org\/open-monorepo\/issues\/500"[^>]*>Request #500/);
  assert.match(page, /id="note" role="status" aria-live="polite">Sent to heyyy…/);
  const row = await owner.env.DB.prepare("SELECT outcome, issue_number FROM requests").bind().first<{ outcome: string | null; issue_number: number }>();
  assert.deepEqual({ ...row }, { outcome: null, issue_number: 500 });
  // While it runs, the site page points to it instead of offering another (it counts toward the day's 5: see below).
  assert.match(await (await owner.get("/sites/potato")).text(), /heyyy is working on “Make the title bigger/);
});

// The request Action's report to heyyy.
const report = (env: ReturnType<typeof testEnv>, body: unknown, token: string | null = "secret") =>
  worker.fetch(new Request("https://heyyy.website/api/progress", { method: "POST", body: JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} }), env);

test("the Action's notes show on the waiting page, then the preview, with a link to it", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  const waiting = (await owner.ask("potato", "Add PBS Kids")).headers.get("location")!;
  assert.equal((await report(owner.env, { issue: 500, note: "Reading your Favorite Websites page" })).status, 204);
  const working = (await (await owner.get(`${waiting}.json`)).json()) as { state: string; note: string };
  assert.equal(working.state, "working");
  assert.equal(working.note, "Reading your Favorite Websites page");
  assert.match(await (await owner.get(waiting)).text(), /Reading your Favorite Websites page…/);
  // One request at a time, even while it waits for the owner.
  assert.equal((await report(owner.env, { issue: 500, ready: { pr: 501 } })).status, 204);
  const ready = (await (await owner.get(`${waiting}.json`)).json()) as { state: string };
  assert.equal(ready.state, "ready");
  const page = await (await owner.get(waiting)).text();
  assert.match(page, /<h1>Your change is ready<\/h1>/);
  assert.match(page, /href="https:\/\/potato\.heyyy\.website\/" target="_blank"[^>]*>See it/);
  const second = await owner.ask("potato", "Another thing");
  assert.equal(second.headers.get("location"), waiting, "a waiting change holds the site to one request");
  // The notes stop once it's ready: a late one changes nothing.
  assert.equal((await report(owner.env, { issue: 500, note: "late" })).status, 404);
});

// Files a request for potato and has the Action report its preview ready; returns its waiting page's address.
async function readyRequest(owner: Awaited<ReturnType<typeof signedIn>>) {
  owner.env.PROGRESS_TOKEN = "secret";
  const waiting = (await owner.ask("potato", "Add PBS Kids")).headers.get("location")!;
  await report(owner.env, { issue: 500, ready: { pr: 501 } });
  return waiting;
}

test("Make it live approves the waiting change once, and the page says so until it's live", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const waiting = await readyRequest(owner);
  assert.match(await (await owner.get(waiting)).text(), /<form method="post" action="\/sites\/potato\/requests\/[0-9a-f-]{36}\/live"><button type="submit">Make it live<\/button><\/form>/);
  const tap = await owner.post(`${waiting}/live`, {}, owner.cookie);
  assert.equal(tap.headers.get("location"), waiting);
  await owner.post(`${waiting}/live`, {}, owner.cookie);
  assert.deepEqual(labeled, ["#500 approved"], "a double tap labels it once");
  const page = await (await owner.get(waiting)).text();
  assert.match(page, /<h1>Putting it live<\/h1>/);
  assert.doesNotMatch(page, /Make it live<\/button>/);
  assert.equal(((await (await owner.get(`${waiting}.json`)).json()) as { state: string }).state, "approved");
  // The live workflow reports back; the owner lands on their site page with the news.
  assert.equal((await report(owner.env, { issue: 500, live: true })).status, 204);
  const done = await (await owner.follow(await owner.get(waiting))).text();
  assert.match(done, /<strong>Done!<\/strong> Your change is live\./);
  // The site takes requests again.
  assert.doesNotMatch(done, /heyyy is working on/);
});

// A fake for the text to Mr. Levine: remembers what was sent, or fails.
const texts: string[] = [];
function fakeTexter(fail = false) {
  texts.length = 0;
  texting.texter = () => ({
    async send(text) {
      if (fail) throw new Error("Bandwidth is down");
      texts.push(text);
    },
  });
}

// heyyy's private photo storage, in memory.
function fakePhotos() {
  const kept = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const store: PhotoStore = {
    async put(key, bytes, contentType) {
      kept.set(key, { bytes, contentType });
    },
    async get(key) {
      const photo = kept.get(key);
      return photo ? { body: new Response(photo.bytes).body!, contentType: photo.contentType } : null;
    },
    async list(prefix) {
      return [...kept.keys()].filter((key) => key.startsWith(prefix));
    },
    async delete(keys) {
      for (const key of keys) kept.delete(key);
    },
  };
  builder.photos = () => store;
  return kept;
}

// A small JPEG whose Exif says where it was taken.
const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 15, ..."Exif\0\0GPS 26N".split("").map((c) => c.charCodeAt(0)), 0xff, 0xdb, 0, 3, 0, 0xff, 0xda, 0, 2, 0x12, 0x34, 0xff, 0xd9]);

async function askWithPhotos(owner: Awaited<ReturnType<typeof signedIn>>, words: string, count: number) {
  const form = new FormData();
  form.append("other", words);
  for (let i = 0; i < count; i++) form.append("photo", new File([PHOTO], `IMG_${i}.jpg`, { type: "image/jpeg" }));
  return worker.fetch(new Request("https://heyyy.website/sites/potato/change", { method: "POST", body: form, headers: { cookie: owner.cookie } }), owner.env);
}

test("photos sent with a request wait privately, for their owner only (ADR 0023)", async () => {
  const filed = fakeIssues();
  const kept = fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const form = await (await owner.get("/sites/potato")).text();
  assert.match(form, /<form method="post" action="\/sites\/potato\/change" class="quiz" enctype="multipart\/form-data">/);
  assert.match(form, /<label for="quiz-photos"[^>]*>Photos/);
  const waiting = (await askWithPhotos(owner, "Add these to recess", 2)).headers.get("location")!;
  const id = waiting.split("/").at(-1)!;
  assert.deepEqual([...kept.keys()], [`_photos/${id}/1.jpg`, `_photos/${id}/2.jpg`, `_photos/${id}/checks.json`]);
  assert.ok(!new TextDecoder().decode(kept.get(`_photos/${id}/1.jpg`)!.bytes).includes("GPS"), "no location kept");
  assert.doesNotMatch(JSON.stringify(filed[0]), /recess/, "the public issue has none of the owner's words");
  const page = await (await owner.get(waiting)).text();
  assert.match(page, new RegExp(`<img src="/sites/potato/requests/${id}/photos/1.jpg" alt="Photo 1 of 2 you sent"`));
  const photo = await owner.get(`/sites/potato/requests/${id}/photos/2.jpg`);
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get("content-type"), "image/jpeg");
  assert.match(photo.headers.get("cache-control")!, /^private/);
  // Nobody else gets it: not signed out, and not by another name.
  const call = (path: string) => worker.fetch(new Request(`https://heyyy.website${path}`), owner.env);
  assert.equal((await call(`/sites/potato/requests/${id}/photos/2.jpg`)).status, 404);
  assert.equal((await owner.get(`/sites/potato/requests/${id}/photos/..%2F..%2Fpotato%2Flive.json`)).status, 404);
  assert.equal((await owner.get(`/sites/potato/requests/${id}/photos/3.jpg`)).status, 404);
});

test("the Action gets a waiting request's photos by its issue, and tells heyyy where they went", async () => {
  fakeIssues();
  const kept = fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  const id = (await askWithPhotos(owner, "Add these to recess", 2)).headers.get("location")!.split("/").at(-1)!;
  const api = (path: string, token: string | null = "secret") => worker.fetch(new Request(`https://heyyy.website/api/photos/${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }), owner.env);
  // Only with the token.
  assert.equal((await api("500", null)).status, 404);
  assert.equal((await api("500", "wrong")).status, 404);
  assert.equal((await api("499")).status, 404, "no request for that issue");
  assert.deepEqual(await (await api("500")).json(), { photos: [{ file: "1.jpg", paths: [] }, { file: "2.jpg", paths: [] }] });
  const one = await api("500/1.jpg");
  assert.equal(one.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(new Uint8Array(await one.arrayBuffer()), kept.get(`_photos/${id}/1.jpg`)!.bytes);
  assert.equal((await api("500/placed.json")).status, 404, "only photos");
  // Places are checked: inside content/ or static/, and the photo's own extension.
  for (const bad of ["../../etc/x.jpg", "content/../hugo.toml", "layouts/x.jpg", "content/a/10.png", "/content/a.jpg", "content/a b.jpg"]) {
    assert.equal((await report(owner.env, { issue: 500, photos: [{ photo: 1, path: bad }] })).status, 400, bad);
  }
  assert.equal((await report(owner.env, { issue: 500, photos: [{ photo: 3, path: "content/a/3.jpg" }] })).status, 400, "no photo 3");
  const placed = [{ photo: 1, path: "content/kindergarten/recess/images/recess/10.jpg" }, { photo: 2, path: "content/kindergarten/recess/images/recess/11.jpeg" }];
  assert.equal((await report(owner.env, { issue: 500, photos: placed })).status, 204);
  assert.deepEqual(await (await api("500")).json(), { photos: [{ file: "1.jpg", paths: [placed[0].path] }, { file: "2.jpg", paths: [placed[1].path] }] });
  // A try again adds its placements to these, and never forgets them.
  await report(owner.env, { issue: 500, ready: { pr: 501 } });
  await owner.post(`/sites/potato/requests/${id}/again`, { note: "Move the second one up" }, owner.cookie);
  const moved = "content/kindergarten/recess/images/recess/12.jpeg";
  assert.equal((await report(owner.env, { issue: 500, photos: [{ photo: 2, path: moved }, { photo: 1, path: placed[0].path }] })).status, 204);
  assert.deepEqual(await (await api("500")).json(), { photos: [{ file: "1.jpg", paths: [placed[0].path] }, { file: "2.jpg", paths: [placed[1].path, moved] }] });
  // While the owner decides, the preview and Make it live can still get them; once it's done, nobody can.
  await report(owner.env, { issue: 500, ready: { pr: 501 } });
  assert.equal((await api("500/2.jpg")).status, 200);
  assert.equal((await report(owner.env, { issue: 500, photos: placed })).status, 404, "places are set while the agent works");
  await report(owner.env, { issue: 500, live: true });
  assert.equal((await api("500")).status, 404);
  assert.equal(kept.size, 0, "live: the photos are in git now, so heyyy lets them go");
});

test("a request that ends without going live lets its photos go too", async () => {
  fakeIssues();
  const kept = fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  await askWithPhotos(owner, "Add these to recess", 2);
  assert.equal(kept.size, 3, "two photos and their checks (#633)");
  assert.equal((await report(owner.env, { issue: 500, end: { outcome: "miss", message: "Couldn't." } })).status, 204);
  assert.equal(kept.size, 0);
});

test("too many photos sends nothing, and says how many fit", async () => {
  const filed = fakeIssues();
  const kept = fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const page = await (await owner.follow(await askWithPhotos(owner, "Add these to recess", 11))).text();
  assert.match(page, /Send up to 10 photos at a time\./);
  assert.equal(filed.length, 0);
  assert.equal(kept.size, 0);
});

test("the Action gets the owner's words from heyyy, privately, and their note on a try again (#1166)", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  const waiting = await readyRequest(owner);
  const words = (token: string | null, issue = 500, method = "GET") => worker.fetch(new Request(`https://heyyy.website/api/requests/${issue}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} }), owner.env);
  assert.equal((await words("secret")).status, 404, "nothing to do while the owner decides");
  await owner.post(`${waiting}/again`, { note: "Make the heading bigger" }, owner.cookie);
  const given = await words("secret");
  assert.equal(given.headers.get("cache-control"), "no-store");
  const both = (await given.json()) as { request: string; note: string | null };
  assert.equal(both.note, "Make the heading bigger");
  const asked = (await owner.env.DB.prepare("SELECT request FROM requests").bind().first<{ request: string }>())!.request;
  assert.equal(both.request, asked);
  assert.match(askOf(both), /asked for it to be different[^]*Make the heading bigger$/);
  assert.equal(askOf({ request: asked, note: null }), asked);
  for (const [token, issue] of [[null, 500], ["wrong", 500], ["secret", 499]] as const) assert.equal((await words(token, issue)).status, 404);
  assert.notEqual((await words("secret", 500, "POST")).status, 200);
});

test("when GitHub won't take a request, its photos are thrown away", async () => {
  fakeIssues(true);
  const kept = fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const page = await (await owner.follow(await askWithPhotos(owner, "Add these to recess", 3))).text();
  assert.match(page, /heyyy couldn(&#39;|')t send that/);
  assert.equal(kept.size, 0);
});

test("Try again sends the owner's note to the agent on the same issue, and the request runs again (#377)", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const waiting = await readyRequest(owner);
  const page = await (await owner.get(waiting)).text();
  assert.match(page, /<form method="post" action="\/sites\/potato\/requests\/[0-9a-f-]{36}\/again" class="try-again">\n<label for="again-note">Not quite right\? What should be different\?<\/label>\n<textarea id="again-note" name="note"[^>]* required><\/textarea>/);
  // Count the cap's uses from the database: with the preview waiting, the site page shows no quiz.
  const used = async () => ((await owner.env.DB.prepare("SELECT (SELECT COUNT(*) FROM requests) + (SELECT COUNT(*) FROM retries) AS n").bind().first<{ n: number }>())!.n);
  assert.equal(await used(), 1);
  const tap = await owner.post(`${waiting}/again`, { note: "  Make the\n heading bigger  " }, owner.cookie);
  assert.equal(tap.headers.get("location"), waiting);
  assert.deepEqual(commented, ["#500 Try again. The owner's note is in heyyy."]);
  assert.equal(await used(), 2, "a try counts toward the cap");
  // It's working again, from the start, and the form is gone until it's ready.
  const working = await (await owner.get(waiting)).text();
  assert.match(working, /<h1>Working on it<\/h1>/);
  assert.doesNotMatch(working, /action="[^"]*\/again"/);
  assert.equal(((await (await owner.get(`${waiting}.json`)).json()) as { state: string }).state, "working");
  // A second tap doesn't send it twice.
  await owner.post(`${waiting}/again`, { note: "Again" }, owner.cookie);
  assert.equal(commented.length, 1);
  // And it comes back ready with a new preview.
  assert.equal((await report(owner.env, { issue: 500, ready: { pr: 501 } })).status, 204);
  assert.match(await (await owner.get(waiting)).text(), /<h1>Your change is ready<\/h1>/);
});

test("a try that couldn't make the change says so, and the change that was waiting stays", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const waiting = await readyRequest(owner);
  await owner.post(`${waiting}/again`, { note: "Make it purple" }, owner.cookie);
  assert.equal((await report(owner.env, { issue: 500, ready: { pr: 501, message: "I can't make the whole page purple without hiding the words." } })).status, 204);
  const page = await (await owner.get(waiting)).text();
  assert.match(page, /<p role="status" class="notice">I can&#39;t make the whole page purple without hiding the words\. Your change from before is still waiting\.<\/p>/);
  assert.match(page, /Make it live<\/button>/);
  // Asking again clears the notice.
  await owner.post(`${waiting}/again`, { note: "Make the title purple" }, owner.cookie);
  await report(owner.env, { issue: 500, ready: { pr: 501 } });
  assert.doesNotMatch(await (await owner.get(waiting)).text(), /class="notice"/);
});

test("Try again needs a note, counts toward the cap, and can be sent again if GitHub refuses", async () => {
  fakeIssues(false, false, true);
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const waiting = await readyRequest(owner);
  const empty = await owner.post(`${waiting}/again`, { note: "   " }, owner.cookie);
  assert.match(await empty.text(), /Say what should be different/);
  const long = await owner.post(`${waiting}/again`, { note: "x".repeat(1001) }, owner.cookie);
  assert.match(await long.text(), /Keep it to 1000 characters or fewer\./);
  // GitHub refuses: the owner is told, the change is still waiting, and the try wasn't counted.
  const refused = await owner.post(`${waiting}/again`, { note: "Bigger" }, owner.cookie);
  assert.match(await refused.text(), /heyyy couldn(&#39;|')t send that just now/);
  assert.equal(((await owner.env.DB.prepare("SELECT COUNT(*) AS n FROM retries").bind().first<{ n: number }>())!.n), 0);
  assert.equal(((await (await owner.get(`${waiting}.json`)).json()) as { state: string }).state, "ready");
  // At the cap, a try is turned down; one request used so far today.
  fakeIssues();
  for (let i = 0; i < 4; i++) await owner.env.DB.prepare("INSERT INTO retries (request_id, owner_id, created_at) SELECT 'x', id, ? FROM owners").bind(Date.now()).run();
  const capped = await owner.post(`${waiting}/again`, { note: "Bigger" }, owner.cookie);
  assert.match(await capped.text(), /You(&#39;|')ve used all 5 of today(&#39;|')s requests/);
  assert.deepEqual(commented, []);
});

test("only the owner can send a change back, and only while it waits", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  const waiting = (await owner.ask("potato", "Add PBS Kids")).headers.get("location")!;
  // Still working: nothing to send back.
  await owner.post(`${waiting}/again`, { note: "Bigger" }, owner.cookie);
  assert.deepEqual(commented, []);
  await report(owner.env, { issue: 500, ready: { pr: 501 } });
  assert.equal((await owner.post(`${waiting}/again`, { note: "Bigger" })).headers.get("location"), "/", "signed out");
  assert.deepEqual(commented, []);
  // Approved: it's going live, so it can't be sent back.
  await owner.post(`${waiting}/live`, {}, owner.cookie);
  await owner.post(`${waiting}/again`, { note: "Bigger" }, owner.cookie);
  assert.deepEqual(commented, []);
});

test("an owner who has left the waiting page is emailed a link when the change is ready (#455)", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  const before = owner.sent.length;
  const waiting = (await owner.ask("potato", "Add PBS Kids")).headers.get("location")!;
  // They never opened the page: no check-ins.
  assert.equal((await report(owner.env, { issue: 500, ready: { pr: 501 } })).status, 204);
  assert.equal(owner.sent.length, before + 1);
  const email = owner.sent.at(-1)!;
  assert.equal(email.to, "owner@example.com");
  assert.equal(email.from.email, "signin@heyyy.website");
  assert.equal(email.subject, "Your change to Potato is ready");
  assert.match(email.text, new RegExp(`https://heyyy\\.website${waiting}\\n`));
  assert.ok(!email.text.includes("PBS Kids") && !email.html.includes("PBS Kids"), "the owner's words stay out of the email");
  assert.match(email.html, new RegExp(`<a href="https://heyyy\\.website${waiting}">Open your change</a>`));
});

test("an owner who is still on the waiting page isn't emailed", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  const before = owner.sent.length;
  const waiting = (await owner.ask("potato", "Add PBS Kids")).headers.get("location")!;
  await owner.get(`${waiting}.json`);
  assert.equal((await report(owner.env, { issue: 500, ready: { pr: 501 } })).status, 204);
  assert.equal(owner.sent.length, before);
  // Back from a long time away, the next try's ready does email.
  await owner.post(`${waiting}/again`, { note: "Bigger" }, owner.cookie);
  await owner.env.DB.prepare("UPDATE requests SET seen_at = ?").bind(Date.now() - 60_000).run();
  await report(owner.env, { issue: 500, ready: { pr: 501, message: "I can't make that bigger." } });
  assert.equal(owner.sent.length, before + 1);
  assert.equal(owner.sent.at(-1)!.subject, "heyyy couldn't make that try for Potato");
  assert.match(owner.sent.at(-1)!.text, /I can't make that bigger\. Your change from before is still waiting for you\./);
});

test("an owner who has left is told when heyyy couldn't make the change, and a failed email stops nothing", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  const before = owner.sent.length;
  await owner.ask("potato", "Add PBS Kids");
  assert.equal((await report(owner.env, { issue: 500, end: { outcome: "miss", message: "I can't add video." } })).status, 204);
  assert.equal(owner.sent.at(-1)!.subject, "heyyy couldn't make your change to Potato");
  assert.match(owner.sent.at(-1)!.text, /I can't add video\. Nothing on your site changed\./);
  assert.equal(owner.sent.length, before + 1);
  // A mailer that fails.
  await owner.env.DB.prepare("DELETE FROM requests").bind().run();
  owner.env.EMAIL = { send: async () => { throw new Error("mail is down"); } };
  await owner.ask("potato", "Add PBS Kids again");
  assert.equal((await report(owner.env, { issue: 501, ready: { pr: 502 } })).status, 204);
  const state = await owner.env.DB.prepare("SELECT outcome FROM requests").bind().first<{ outcome: string }>();
  assert.equal(state!.outcome, "ready");
});

test("Get help comments the owner's note, labels the issue for Mr. Levine, and texts him once (#375)", async () => {
  fakeIssues();
  fakeTexter();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const waiting = await readyRequest(owner);
  const page = await (await owner.get(waiting)).text();
  assert.match(page, /<form method="post" action="\/sites\/potato\/requests\/[0-9a-f-]{36}\/help" class="try-again">/);
  assert.match(page, /<label for="help-note">Still stuck\? Tell Mr\. Levine what's wrong\.<\/label>/);
  const tap = await owner.post(`${waiting}/help`, { note: "  It cut off\n my second photo  " }, owner.cookie);
  assert.equal(tap.headers.get("location"), waiting);
  assert.deepEqual(commented, ["#500 Get help. The owner's note is in heyyy."]);
  assert.equal((await owner.env.DB.prepare("SELECT message FROM requests").bind().first<{ message: string }>())!.message, "It cut off my second photo");
  assert.deepEqual(labeled, ["#500 ready-for-human"]);
  assert.deepEqual(texts, [`heyyy needs you: Potato\n"It cut off my second photo"\nRequest: https://github.com/mrlevine-org/open-monorepo/issues/500\nPull request: https://github.com/mrlevine-org/open-monorepo/pull/501`]);
  // The owner waits for him; it can't go live or be sent back meanwhile, and a second tap sends nothing.
  const helping = await (await owner.get(waiting)).text();
  assert.match(helping, /<h1>Mr\. Levine is looking at it<\/h1>/);
  assert.doesNotMatch(helping, /action="[^"]*\/(live|again|help)"/);
  assert.equal(((await (await owner.get(`${waiting}.json`)).json()) as { state: string }).state, "helping");
  await owner.post(`${waiting}/help`, { note: "Again" }, owner.cookie);
  await owner.post(`${waiting}/live`, {}, owner.cookie);
  await owner.post(`${waiting}/again`, { note: "Again" }, owner.cookie);
  assert.equal(commented.length, 1);
  assert.deepEqual(labeled, ["#500 ready-for-human"]);
  // When his fix's new preview is up, the owner is back at Make it live; one who left the page is emailed.
  const before = owner.sent.length;
  await owner.env.DB.prepare("UPDATE requests SET seen_at = ?").bind(Date.now() - 60_000).run();
  // Only his fix does it: a plain ready report, or one for a change nobody asked help with, moves nothing.
  assert.equal((await report(owner.env, { issue: 999, fixed: { pr: 501 } })).status, 404);
  assert.equal((await report(owner.env, { issue: 500, fixed: { pr: 502 } })).status, 204);
  assert.equal(owner.sent.length, before + 1);
  assert.match(await (await owner.get(waiting)).text(), /<h1>Your change is ready<\/h1>/);
  assert.equal((await owner.env.DB.prepare("SELECT preview_pr AS pr FROM requests").bind().first<{ pr: number }>())!.pr, 502);
  // A report that isn't from his fix does nothing once it's ready: it can't be reported ready twice.
  assert.equal((await report(owner.env, { issue: 500, ready: { pr: 501 } })).status, 404);
});

test("Get help needs a note, texts a long one short, and keeps the help if only the text fails", async () => {
  fakeIssues();
  fakeTexter(true);
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const waiting = await readyRequest(owner);
  assert.match(await (await owner.post(`${waiting}/help`, { note: " " }, owner.cookie)).text(), /Tell Mr\. Levine what(&#39;|')s wrong/);
  assert.deepEqual(commented, []);
  // The text fails: the comment and label still stand, so he can find it on GitHub, and the owner is told he's looking.
  const tap = await owner.post(`${waiting}/help`, { note: "x".repeat(300) }, owner.cookie);
  assert.equal(tap.headers.get("location"), waiting);
  assert.equal(commented.length, 1);
  assert.deepEqual(labeled, ["#500 ready-for-human"]);
  assert.equal(((await (await owner.get(`${waiting}.json`)).json()) as { state: string }).state, "helping");
});

test("if GitHub won't take a Get help, it's undone and the owner can send it again; no texter, no button", async () => {
  fakeIssues(false, false, true);
  fakeTexter();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const waiting = await readyRequest(owner);
  const refused = await owner.post(`${waiting}/help`, { note: "It's wrong" }, owner.cookie);
  assert.match(await refused.text(), /heyyy couldn(&#39;|')t send that just now/);
  assert.deepEqual(texts, [], "no text if GitHub didn't take it");
  assert.equal(((await (await owner.get(`${waiting}.json`)).json()) as { state: string }).state, "ready");
  // Without the Bandwidth secrets there's no button, and a tap does nothing.
  texting.texter = () => null;
  fakeIssues();
  assert.doesNotMatch(await (await owner.get(waiting)).text(), /\/help"/);
  await owner.post(`${waiting}/help`, { note: "It's wrong" }, owner.cookie);
  assert.deepEqual(commented, []);
});

test("if GitHub won't take the approval, the owner can tap Make it live again", async () => {
  fakeIssues(false, true);
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const waiting = await readyRequest(owner);
  const page = await (await owner.follow(await owner.post(`${waiting}/live`, {}, owner.cookie))).text();
  assert.match(page, /heyyy couldn(&#39;|')t put that live just now/);
  assert.match(await (await owner.get(waiting)).text(), /Make it live<\/button>/);
});

test("only the owner can make a change live, and only a waiting one", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  const waiting = (await owner.ask("potato", "Add PBS Kids")).headers.get("location")!;
  // Still working: nothing to approve.
  await owner.post(`${waiting}/live`, {}, owner.cookie);
  assert.deepEqual(labeled, []);
  // Signed out: back to the home page.
  await report(owner.env, { issue: 500, ready: { pr: 501 } });
  assert.equal((await owner.post(`${waiting}/live`, {})).headers.get("location"), "/");
  assert.deepEqual(labeled, []);
  // A live report for a request that isn't waiting or running changes nothing.
  assert.equal((await report(owner.env, { issue: 999, live: true })).status, 404);
});

test("when the Action can't make the change, the owner is told why on their site page", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  const waiting = (await owner.ask("potato", "Add my students' names")).headers.get("location")!;
  await report(owner.env, { issue: 500, end: { outcome: "miss", message: "The site's rules don't allow student names." } });
  const page = await (await owner.follow(await owner.get(waiting))).text();
  assert.match(page, /heyyy can(&#39;|')t do that yet\./);
  assert.match(page, /The site(&#39;|')s rules don(&#39;|')t allow student names\./);
  assert.match(page, /Nothing on your site changed\./);
});

test("reports need the token, a real issue and a well-formed body", async () => {
  fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  await owner.ask("potato", "Add PBS Kids");
  assert.equal((await report(owner.env, { issue: 500, note: "x" })).status, 404, "no token is set");
  owner.env.PROGRESS_TOKEN = "secret";
  assert.equal((await report(owner.env, { issue: 500, note: "x" }, null)).status, 404);
  assert.equal((await report(owner.env, { issue: 500, note: "x" }, "wrong")).status, 404);
  assert.equal((await report(owner.env, { issue: 999, note: "x" })).status, 404);
  assert.equal((await report(owner.env, { issue: "500", note: "x" })).status, 400);
  assert.equal((await report(owner.env, { issue: 500, end: { outcome: "done", message: "x" } })).status, 400);
  assert.equal((await report(owner.env, { issue: 500, note: "<script>alert(1)</script>" })).status, 204);
  const page = await (await owner.get(`/sites/potato`)).text();
  assert.doesNotMatch(page, /<script>alert/);
});

test("the public issue says which site asked, and none of the owner's words (#1166)", async () => {
  const filed = fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const words = "Please change the colors of the whole site to something warmer and friendlier for my customers " + "x".repeat(50);
  await owner.follow(await owner.ask("potato", words));
  assert.equal(filed[0].title, "[potato] A request from the owner");
  assert.doesNotMatch(filed[0].body, /colors|customers|xxx/);
  assert.equal((await owner.env.DB.prepare("SELECT request FROM requests").bind().first<{ request: string }>())!.request, words);
});

test("when GitHub refuses, the owner is told to try again, nothing is saved, and the log never holds their words", async () => {
  fakeIssues(true);
  const logged: unknown[][] = [];
  const realError = console.error;
  console.error = (...args: unknown[]) => void logged.push(args);
  try {
    const owner = await signedIn(fakeArtifacts().artifacts);
    await owner.create("Potato");
    const page = await (await owner.follow(await owner.ask("potato", "my private idea"))).text();
    assert.match(page, /heyyy couldn&#39;t send that\. Please try again in a minute\./);
    assert.match(page, /5 requests left today\./, "a failed try doesn't use up a request");
    assert.equal((await owner.env.DB.prepare("SELECT COUNT(*) AS n FROM requests").bind().first<{ n: number }>())!.n, 0);
  } finally {
    console.error = realError;
  }
  assert.doesNotMatch(JSON.stringify(logged), /private idea/);
});

test("the sixth request in a day is refused and never reaches GitHub", async () => {
  const filed = fakeIssues();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  // Each is answered before the next, since a site works on one request at a time.
  for (let i = 1; i <= 5; i++) {
    await owner.ask("potato", `Change ${i}`);
    await report(owner.env, { issue: 499 + i, end: { outcome: "miss", message: "No." } });
  }
  const page = await (await owner.follow(await owner.ask("potato", "Change 6"))).text();
  assert.match(page, /You&#39;ve used all 5 of today&#39;s requests\./);
  assert.equal(filed.length, 5);
});


test("a photo that shows a face or a name is held: never listed or sent to the Action, and the owner is told why (#633)", async () => {
  fakeIssues();
  fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  let n = 0;
  builder.guard = () => async () => (++n === 2 ? { held: "face" } : n === 3 ? { held: "name" } : { ok: true });
  const waiting = (await askWithPhotos(owner, "Add these to recess", 3)).headers.get("location")!;
  const api = (path: string) => worker.fetch(new Request(`https://heyyy.website/api/photos/${path}`, { headers: { authorization: "Bearer secret" } }), owner.env);
  assert.deepEqual(await (await api("500")).json(), { photos: [{ file: "1.jpg", paths: [] }] }, "only the clear photo is listed");
  assert.equal((await api("500/1.jpg")).status, 200);
  assert.equal((await api("500/2.jpg")).status, 404, "a held photo is never sent, so nothing can place or commit it");
  assert.equal((await api("500/3.jpg")).status, 404);
  const page = await (await owner.get(waiting)).text();
  assert.match(page, /Photo 2 shows a face, so heyyy left it out of your change\. Photo 3 shows someone&#39;s name, so heyyy left it out of your change\./);
  assert.match(page, /crop or blur the faces and names and send it with a new request/);
  // The owner still sees all three, privately.
  assert.match(page, /alt="Photo 3 of 3 you sent"/);
});

test("when the check fails or never ran, the photo is held: it fails closed (#633)", async () => {
  fakeIssues();
  const kept = fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  owner.env.PROGRESS_TOKEN = "secret";
  builder.guard = () => async () => {
    throw new Error("vision model down");
  };
  const waiting = (await askWithPhotos(owner, "Add this", 1)).headers.get("location")!;
  const id = waiting.split("/").at(-1)!;
  const api = (path: string) => worker.fetch(new Request(`https://heyyy.website/api/photos/${path}`, { headers: { authorization: "Bearer secret" } }), owner.env);
  assert.deepEqual(await (await api("500")).json(), { photos: [] });
  assert.match(await (await owner.get(waiting)).text(), /Photo 1 couldn&#39;t be checked, so heyyy left it out of your change\./);
  // A request from before the check existed has no verdicts at all: nothing of it is sent either.
  kept.delete(`_photos/${id}/checks.json`);
  assert.equal((await api("500/1.jpg")).status, 404);
});

// A request with two clear photos the agent placed, ready as a preview (#637); returns what the tests need.
async function readyWithPhotos(owner: Awaited<ReturnType<typeof signedIn>>) {
  owner.env.PROGRESS_TOKEN = "secret";
  const waiting = (await askWithPhotos(owner, "Add these to recess", 2)).headers.get("location")!;
  const id = waiting.split("/").at(-1)!;
  const placed = [{ photo: 1, path: "content/recess/1.jpg", alt: "Children playing tag" }, { photo: 2, path: "content/recess/2.jpg" }];
  assert.equal((await report(owner.env, { issue: 500, photos: placed })).status, 204);
  await report(owner.env, { issue: 500, ready: { pr: 501 } });
  return { waiting, id };
}

const reviewCall = (owner: Awaited<ReturnType<typeof signedIn>>, path: string, decision?: string) =>
  worker.fetch(
    new Request(`https://heyyy.website${path}`, decision ? { method: "POST", body: new URLSearchParams({ decision }) } : {}),
    owner.env,
  );

test("Make it live on a change with photos texts Mr. Levine a one-time link, and nothing goes live until he says OK (#637)", async () => {
  fakeIssues();
  fakeTexter();
  fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const { waiting } = await readyWithPhotos(owner);
  await owner.post(`${waiting}/live`, {}, owner.cookie);
  await owner.post(`${waiting}/live`, {}, owner.cookie);
  assert.deepEqual(labeled, [], "not approved yet");
  assert.equal(texts.length, 1, "a double tap texts once");
  const token = /https:\/\/heyyy\.website\/review\/([A-Za-z0-9_-]{43})$/.exec(texts[0])?.[1];
  assert.ok(token, texts[0]);
  assert.match(texts[0], /^heyyy: 2 photos to check for Potato\n/);
  assert.ok(!texts[0].includes("Add these to recess"), "the owner's words aren't texted");
  const page = await (await owner.get(waiting)).text();
  assert.match(page, /<h1>Mr\. Levine is checking your photos<\/h1>/);
  assert.doesNotMatch(page, /Make it live<\/button>/);
  assert.equal(((await (await owner.get(`${waiting}.json`)).json()) as { state: string }).state, "reviewing");
  // The link needs no sign-in; the page shows the photos full size with their alt text, and is private.
  const review = await reviewCall(owner, `/review/${token}`);
  assert.equal(review.status, 200);
  assert.equal(review.headers.get("cache-control"), "no-store");
  const body = await review.text();
  assert.match(body, new RegExp(`<img src="/review/${token}/photos/1.jpg" alt="Children playing tag">`));
  assert.match(body, /Alt text: “Children playing tag”/);
  assert.match(body, /Alt text: <strong>none<\/strong>/);
  assert.equal((await reviewCall(owner, `/review/${token}/photos/2.jpg`)).headers.get("content-type"), "image/jpeg");
  assert.equal((await reviewCall(owner, `/review/${token}/photos/3.jpg`)).status, 404);
  assert.equal((await reviewCall(owner, `/review/${"x".repeat(43)}`)).status, 404, "a wrong link finds nothing");
  // OK approves it once, like Make it live; the link is used up.
  assert.equal((await reviewCall(owner, `/review/${token}`, "ok")).status, 200);
  assert.deepEqual(labeled, ["#500 approved"]);
  assert.equal((await reviewCall(owner, `/review/${token}`, "ok")).status, 404);
  assert.equal((await reviewCall(owner, `/review/${token}`)).status, 404);
  assert.equal(((await (await owner.get(`${waiting}.json`)).json()) as { state: string }).state, "approved");
  assert.equal((await report(owner.env, { issue: 500, live: true })).status, 204);
});

test("Not OK ends the request, deletes the photos, tells the owner why, and lets them ask again (#637)", async () => {
  fakeIssues();
  fakeTexter();
  const kept = fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const { waiting, id } = await readyWithPhotos(owner);
  await owner.post(`${waiting}/live`, {}, owner.cookie);
  const token = /review\/([A-Za-z0-9_-]{43})/.exec(texts[0])![1];
  assert.equal((await reviewCall(owner, `/review/${token}`, "maybe")).status, 200, "an unclear answer asks again");
  assert.deepEqual(labeled, []);
  assert.equal((await reviewCall(owner, `/review/${token}`, "not-ok")).status, 200);
  assert.deepEqual(labeled, ["#500 declined"]);
  assert.match(commented.at(-1)!, /didn't approve/);
  assert.deepEqual([...kept.keys()].filter((key) => key.startsWith(`_photos/${id}/`)), [], "the photos are gone");
  assert.equal((await reviewCall(owner, `/review/${token}`, "ok")).status, 404, "the link is used up");
  assert.deepEqual(labeled, ["#500 declined"], "OK after Not OK does nothing");
  const done = await (await owner.follow(await owner.get(waiting))).text();
  assert.match(done, /Mr\. Levine checked your photos and didn(?:'|&#39;)t approve them/);
  const again = await owner.ask("potato", "Add one more thing");
  assert.match(again.headers.get("location")!, /\/requests\//, "the site takes requests again");
});

test("if Mr. Levine can't be texted, a change with photos isn't held or put live, and its owner can tap again (#637)", async () => {
  fakeIssues();
  fakePhotos();
  const owner = await signedIn(fakeArtifacts().artifacts);
  await owner.create("Potato");
  const { waiting } = await readyWithPhotos(owner);
  fakeTexter(true);
  const failed = await (await owner.follow(await owner.post(`${waiting}/live`, {}, owner.cookie))).text();
  assert.match(failed, /couldn&#39;t ask Mr\. Levine to check your photos/);
  texting.texter = () => null;
  await owner.post(`${waiting}/live`, {}, owner.cookie);
  assert.deepEqual(labeled, [], "never put live without his check");
  assert.match(await (await owner.get(waiting)).text(), /Make it live<\/button>/);
  fakeTexter();
  await owner.post(`${waiting}/live`, {}, owner.cookie);
  assert.equal(texts.length, 1);
});
