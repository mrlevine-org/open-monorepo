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
const { REQUEST, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN, ISSUE, PROGRESS_TOKEN } = process.env;
if (!site || !resultFile || !REQUEST?.trim() || !CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_AI_TOKEN) {
  console.error("Usage: REQUEST=... CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_AI_TOKEN=... node scripts/answer-request.ts <site folder> <result file>");
  process.exit(2);
}

// With ISSUE and PROGRESS_TOKEN set, what the agent is doing goes to heyyy for the owner's waiting page (#376). The
// token is only ever sent to heyyy.website. A report that fails is dropped: the change doesn't depend on it.
let lastNote = "";
async function onNote(note: string): Promise<void> {
  if (!ISSUE || !PROGRESS_TOKEN || note === lastNote) return;
  lastNote = note;
  await fetch("https://heyyy.website/api/progress", {
    method: "POST",
    headers: { authorization: `Bearer ${PROGRESS_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ issue: Number(ISSUE), note }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

const brief = await readFile(join(site, "CLAUDE.md"), "utf8").catch(() => undefined);
const result = await answerRequest({
  files: diskSite(site),
  brain: workersBrain(aiApi(CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN)),
  check: siteCheck(site),
  request: REQUEST,
  brief,
  onNote,
});

const answer =
  result.kind === "done"
    ? { done: true, type: result.type, summary: result.summary, message: result.message }
    : { done: false, reason: result.reason, error: result.kind === "error" };
await writeFile(resultFile, JSON.stringify(answer));
console.log(result.kind === "done" ? `Done: ${result.message} (${result.changed.join(", ")})` : `Not done (${result.kind}): ${result.reason}`);
