import assert from "node:assert/strict";
import { test } from "node:test";
import git from "isomorphic-git";
import { BOILERPLATE_VERSION } from "../src/boilerplate.ts";
import worker, { type Env } from "../src/index.ts";
import type { MemoryFS } from "../src/memory-fs.ts";
import { createSite, type Artifacts, type Push } from "../src/sites.ts";
import { testDatabase, testMailer } from "./fakes.ts";

// Stands in for the Artifacts binding, and remembers what heyyy asked of it.
function fakeArtifacts() {
  const calls: string[] = [];
  const artifacts: Artifacts = {
    async create(name) {
      calls.push(`create ${name}`);
      return { name, remote: `https://acct.artifacts.cloudflare.net/git/sites/${name}.git`, token: "art_v1_secret?expires=1" };
    },
    async delete(name) {
      calls.push(`delete ${name}`);
      return true;
    },
  };
  return { artifacts, calls };
}

// Catches what would be pushed, so the commit can be read back from memory.
function capturePush() {
  const pushed: { fs?: MemoryFS; dir?: string; url?: string; token?: string } = {};
  const push: Push = async (args) => {
    Object.assign(pushed, args);
  };
  return { push, pushed };
}

test("a new site is one commit holding the boilerplate, pinned to its version", async () => {
  const { artifacts, calls } = fakeArtifacts();
  const { push, pushed } = capturePush();

  const site = await createSite(artifacts, "test-site", "Test Site", push);

  assert.deepEqual(calls, ["create test-site"]);
  assert.equal(site.remote, "https://acct.artifacts.cloudflare.net/git/sites/test-site.git");
  assert.equal(pushed.url, site.remote);

  const fs = pushed.fs!;
  const dir = pushed.dir!;
  const log = await git.log({ fs, dir });
  assert.equal(log.length, 1);
  assert.equal(log[0].oid, site.commit);
  assert.equal(log[0].commit.author.name, "heyyy");

  const files = await git.listFiles({ fs, dir });
  assert.deepEqual(files.sort(), [".heyyy.json", "README.md", "content/_index.md", "hugo.toml", "layouts/index.html"]);

  const pin = JSON.parse((await fs.promises.readFile(`${dir}/.heyyy.json`, "utf8")) as string);
  assert.equal(pin.boilerplate, BOILERPLATE_VERSION);
  assert.match((await fs.promises.readFile(`${dir}/layouts/index.html`, "utf8")) as string, /<html lang=/);
});

test("if the push fails, the empty repo is deleted", async () => {
  const { artifacts, calls } = fakeArtifacts();
  const failing: Push = async () => {
    throw new Error("push refused");
  };
  await assert.rejects(createSite(artifacts, "test-site", "Test Site", failing), /push refused/);
  assert.deepEqual(calls, ["create test-site", "delete test-site"]);
});

test("a bad site name is refused before anything is created", async () => {
  const { artifacts, calls } = fakeArtifacts();
  await assert.rejects(createSite(artifacts, "Bad Name!", "Test", capturePush().push), /site name/);
  assert.deepEqual(calls, []);
});

test("the dev route doesn't exist unless DEV_ROUTES is on", async () => {
  const { artifacts, calls } = fakeArtifacts();
  const env = { GITHUB_CLIENT_ID: "", GITHUB_CLIENT_SECRET: "", GITHUB_APP_SLUG: "", ARTIFACTS: artifacts, DB: testDatabase(), EMAIL: testMailer().mailer } satisfies Env;
  const request = new Request("https://heyyy.website/dev/sites", { method: "POST", body: JSON.stringify({ name: "x1", title: "X" }) });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 404);
  assert.deepEqual(calls, []);
});
