import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSite, type BuildBox, type BuiltFile, type SiteRepos } from "../src/build.ts";

// Stands in for the Artifacts binding, and remembers the tokens heyyy asked for.
function fakeRepos() {
  const tokens: { scope: string; ttl: number }[] = [];
  const repos: SiteRepos = {
    async get(name) {
      return {
        async info() {
          return { remote: `https://acct.artifacts.cloudflare.net/git/sites/${name}.git` };
        },
        async createToken(scope, ttl) {
          tokens.push({ scope, ttl });
          return { plaintext: "art_v1_secret?expires=1" };
        },
      };
    },
  };
  return { repos, tokens };
}

// Stands in for the Sandbox: records what ran, and answers like git and Hugo would.
function fakeBox(options: { hugoExit?: number; cloneFails?: boolean; files?: BuiltFile[] } = {}) {
  const ran: string[] = [];
  const clones: { remote: string; password: string; dir: string }[] = [];
  const box: BuildBox = {
    async clone(remote, password, dir) {
      if (options.cloneFails) throw new Error("clone failed: 404");
      clones.push({ remote, password, dir });
    },
    async run(argv) {
      ran.push(argv.join(" "));
      if (argv[0] === "git") return { exitCode: 0, stdout: "abc123\n", stderr: "" };
      if (argv[0] === "hugo") return { exitCode: options.hugoExit ?? 0, stdout: "Pages | 1", stderr: options.hugoExit ? "ERROR template missing" : "" };
      return { exitCode: 0, stdout: "", stderr: "" };
    },
    async list() {
      return options.files ?? [
        { path: "sitemap.xml", size: 300 },
        { path: "index.html", size: 900 },
        { path: "404.html", size: 400 },
      ];
    },
    async read() {
      throw new Error("builds don't read files");
    },
  };
  return { box, ran, clones };
}

function clock(...times: number[]) {
  return () => times.shift() ?? 0;
}

test("a build clones the site with a short read token, runs Hugo, and lists the built pages", async () => {
  const { repos, tokens } = fakeRepos();
  const { box, ran, clones } = fakeBox();

  const result = await buildSite(repos, box, "potato", clock(1000, 5200));

  assert.deepEqual(tokens, [{ scope: "read", ttl: 120 }]);
  assert.deepEqual(clones, [{ remote: "https://acct.artifacts.cloudflare.net/git/sites/potato.git", password: "art_v1_secret", dir: "/workspace/site" }]);
  assert.deepEqual(ran, [
    "rm -rf /workspace/site /workspace/public",
    "git rev-parse HEAD",
    "hugo --minify --baseURL https://potato.heyyy.website/ --destination /workspace/public",
  ]);
  assert.deepEqual(result, {
    ok: true,
    name: "potato",
    commit: "abc123",
    pages: 2,
    files: [
      { path: "404.html", size: 400 },
      { path: "index.html", size: 900 },
      { path: "sitemap.xml", size: 300 },
    ],
    ms: 4200,
  });
});

test("when Hugo fails, the build says so and keeps the end of its log", async () => {
  const { repos } = fakeRepos();
  const { box } = fakeBox({ hugoExit: 1 });

  const result = await buildSite(repos, box, "potato");

  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.reason === "Hugo couldn't build the site.");
  assert.ok(!result.ok && result.log.includes("ERROR template missing"));
});

test("when the clone fails, nothing else runs in the container", async () => {
  const { repos } = fakeRepos();
  const { box, ran } = fakeBox({ cloneFails: true });

  const result = await buildSite(repos, box, "potato");

  assert.ok(!result.ok && result.reason === "heyyy couldn't fetch the site's files.");
  assert.deepEqual(ran, ["rm -rf /workspace/site /workspace/public"]);
});
