// Runs a list of requests through heyyy's agent against copies of a site, the way real requests run (#107):
//   node scripts/bake-off.ts <site folder> <requests.json> <rounds> <output folder>
// Each run copies the site (leaving out public/, resources/ and node_modules/) to <temp>/sites/<name>, beside a link to
// the repo's packages/ so Hugo finds the theme (a site's hugo.toml says ../../packages), runs scripts/answer-request.ts on
// the copy with the request, and saves the answer and the diff. summary.md lists every run for grading. Needs the same
// CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN as answer-request.ts, so it runs in GitHub (.github/workflows/bake-off.yml).
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const [siteArg, requestsFile, roundsArg, outArg] = process.argv.slice(2);
const rounds = Number(roundsArg);
if (!siteArg || !requestsFile || !(rounds >= 1) || !outArg) throw new Error("Usage: bake-off.ts <site folder> <requests.json> <rounds> <output folder>");
const site = resolve(siteArg);
const packages = resolve(site, "..", "..", "packages");
const out = resolve(outArg);
const answerScript = new URL("./answer-request.ts", import.meta.url).pathname;
const requests = JSON.parse(await readFile(requestsFile, "utf8")) as { id: string; request: string; expect: string }[];

await mkdir(out, { recursive: true });
const rows: string[] = [];
const keep = (path: string) => !/(^|[\\/])(public|resources|node_modules|\.hugo_build\.lock)([\\/]|$)/.test(path.slice(site.length));

for (const { id, request, expect } of requests) {
  for (let round = 1; round <= rounds; round++) {
    const work = await mkdtemp(join(tmpdir(), "bake-"));
    const copy = join(work, "sites", basename(site));
    const before = join(work, "before");
    await cp(site, copy, { recursive: true, filter: keep });
    await cp(site, before, { recursive: true, filter: keep });
    await symlink(packages, join(work, "packages"));
    const resultFile = join(work, "answer.json");
    const run = spawnSync("node", [answerScript, copy, resultFile], { env: { ...process.env, REQUEST: request }, encoding: "utf8", timeout: 15 * 60_000 });
    const answer = await readFile(resultFile, "utf8").then(JSON.parse, () => ({ done: false, reason: `no answer (exit ${run.status}): ${(run.stderr || run.stdout || "").trim().slice(-300)}` }));
    const diff = spawnSync("git", ["diff", "--no-index", "--no-color", "-U1", "--", before, copy], { encoding: "utf8", maxBuffer: 50_000_000 }).stdout
      .replaceAll(`${before}/`, "").replaceAll(`${copy}/`, "");
    const name = `${id}-${round}`;
    await writeFile(join(out, `${name}.json`), JSON.stringify({ id, round, request, expect, answer, log: run.stdout.slice(-4000) }, null, 2));
    await writeFile(join(out, `${name}.diff`), diff);
    const changed = (diff.match(/^diff --git /gm) ?? []).length;
    rows.push(`| ${id} | ${round} | ${answer.done ? "done" : "no change"} | ${changed} | ${String(answer.done ? answer.message : answer.reason).replace(/\s+/g, " ").replaceAll("|", "/").slice(0, 160)} |`);
    console.log(rows.at(-1));
    await rm(work, { recursive: true, force: true });
  }
}

await writeFile(join(out, "summary.md"), ["| request | round | result | files changed | message |", "|---|---|---|---|---|", ...rows, ""].join("\n"));
