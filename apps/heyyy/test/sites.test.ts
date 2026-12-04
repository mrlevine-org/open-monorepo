import assert from "node:assert/strict";
import { test } from "node:test";
import git from "isomorphic-git";
import { BOILERPLATE_VERSION } from "../src/boilerplate.ts";
import type { MemoryFS } from "../src/memory-fs.ts";
import { createSite, type Artifacts, type Push } from "../src/sites.ts";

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
  // The site's own files, then heyyy's theme, vendored (ADR 0006).
  const own = files.filter((file) => !file.startsWith("_vendor/")).sort();
  assert.deepEqual(own, [".heyyy.json", "AGENTS.md", "CLAUDE.md", "README.md", "go.mod", "go.sum", "hugo.yaml"]);
  assert.ok(files.includes("_vendor/modules.txt"));
  assert.ok(files.includes("_vendor/heyyy.website/theme/layouts/baseof.html"));
  assert.ok(files.includes("_vendor/heyyy.website/theme/LICENSE"));

  const pin = JSON.parse((await fs.promises.readFile(`${dir}/.heyyy.json`, "utf8")) as string);
  assert.equal(pin.boilerplate, BOILERPLATE_VERSION);
  assert.equal(await fs.promises.readFile(`${dir}/CLAUDE.md`, "utf8"), "@AGENTS.md\n");
  assert.match((await fs.promises.readFile(`${dir}/AGENTS.md`, "utf8")) as string, /^# Test Site\n[\s\S]*## About[\s\S]*## Rules[\s\S]*## How to work here[\s\S]*## Ideas[\s\S]*## Up next/);
  const read = async (path: string) => (await fs.promises.readFile(`${dir}/${path}`, "utf8")) as string;
  assert.match(await read("hugo.yaml"), /^baseURL: \/\nlanguageCode: en\ntitle: "Test Site"\nmodule:\n  imports:\n    - path: heyyy\.website\/theme\n/);
  assert.match(await read("go.mod"), /^module heyyy\.website\/sites\/test-site\n\ngo 1\.21\n\nrequire heyyy\.website\/theme v\d+\.\d+\.\d+ \/\/ indirect\n$/);
  assert.match(await read("go.sum"), /^heyyy\.website\/theme v/);
  assert.match(await read("_vendor/heyyy.website/theme/LICENSE"), /MIT License/);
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
