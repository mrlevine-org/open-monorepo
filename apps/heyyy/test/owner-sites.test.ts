import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import worker, { type Env } from "../src/index.ts";
import { slugify } from "../src/owner-sites.ts";
import { transport, type Artifacts } from "../src/sites.ts";
import { testDatabase, testMailer } from "./fakes.ts";

const realPush = transport.push;
afterEach(() => {
  transport.push = realPush;
});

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
  const env = { GITHUB_CLIENT_ID: "", GITHUB_CLIENT_SECRET: "", GITHUB_APP_SLUG: "", ARTIFACTS: artifacts, DB: testDatabase(), EMAIL: mailer } satisfies Env;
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
