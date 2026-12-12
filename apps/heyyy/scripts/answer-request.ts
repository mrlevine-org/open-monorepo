// Answers one request with heyyy's agent (ADR 0022), in the request Action: node scripts/answer-request.ts <site folder> <result file>
// The owner's words come in REQUEST; the Workers AI API's in CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN.
// The result file gets { done, type, summary, message, reason } as JSON, for the workflow's commit and pull request.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { answerRequest } from "../src/agent.ts";
import { workersBrain } from "../src/ai.ts";
import { aiApi } from "../src/ai-api.ts";
import { diskSite, siteCheck } from "../src/disk-site.ts";

const [site, resultFile] = process.argv.slice(2);
const { REQUEST, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN } = process.env;
if (!site || !resultFile || !REQUEST?.trim() || !CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_AI_TOKEN) {
  console.error("Usage: REQUEST=... CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_AI_TOKEN=... node scripts/answer-request.ts <site folder> <result file>");
  process.exit(2);
}

const brief = await readFile(join(site, "CLAUDE.md"), "utf8").catch(() => undefined);
const result = await answerRequest({
  files: diskSite(site),
  brain: workersBrain(aiApi(CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN)),
  check: siteCheck(site),
  request: REQUEST,
  brief,
});

const answer =
  result.kind === "done"
    ? { done: true, type: result.type, summary: result.summary, message: result.message }
    : { done: false, reason: result.reason, error: result.kind === "error" };
await writeFile(resultFile, JSON.stringify(answer));
console.log(result.kind === "done" ? `Done: ${result.message} (${result.changed.join(", ")})` : `Not done (${result.kind}): ${result.reason}`);
