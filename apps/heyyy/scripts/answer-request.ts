// Answers one request with heyyy's agent (ADR 0022), in the request Action: node scripts/answer-request.ts <site folder> <result file>
// The owner's words come in REQUEST; the Workers AI API's in CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN.
// The result file gets { done, type, summary, message, photos, reason } as JSON, for the workflow's commit and pull
// request. `photos` lists where the agent put each photo the owner sent (ADR 0023): those files stay out of the commit
// until the owner makes the change live.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { answerRequest, type SentPhoto } from "../src/agent.ts";
import { draftAlt } from "../src/alt-text.ts";
import { workersBrain } from "../src/ai.ts";
import { aiApi } from "../src/ai-api.ts";
import { diskSite, siteCheck } from "../src/disk-site.ts";
import { kindOf } from "../src/photos.ts";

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

const HEYYY = "https://heyyy.website";
const ai = aiApi(CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN);

// The photos the owner sent, from heyyy, each with alt text drafted from what's in it. A photo heyyy can't give is
// left out, and the run goes on: the agent can still change the words.
async function sentPhotos(): Promise<SentPhoto[]> {
  if (!ISSUE || !PROGRESS_TOKEN) return [];
  const headers = { authorization: `Bearer ${PROGRESS_TOKEN}` };
  const listed = await fetch(`${HEYYY}/api/photos/${Number(ISSUE)}`, { headers, signal: AbortSignal.timeout(15000) });
  if (!listed.ok) return [];
  const { photos } = (await listed.json()) as { photos: { file: string; paths: string[] }[] };
  const sent: SentPhoto[] = [];
  // A photo an earlier try already placed is on the site now (the workflow put it there): not the agent's to place again.
  for (const { file, paths } of photos) {
    if (paths.length) continue;
    const response = await fetch(`${HEYYY}/api/photos/${Number(ISSUE)}/${encodeURIComponent(file)}`, { headers, signal: AbortSignal.timeout(30000) });
    if (!response.ok) continue;
    const bytes = new Uint8Array(await response.arrayBuffer());
    const kind = kindOf(bytes);
    if (!kind) continue;
    const alt = await draftAlt(ai, bytes, kind, REQUEST!).catch(() => "");
    sent.push({ n: parseInt(file), kind, alt, bytes });
  }
  return sent;
}

// Where the photos went, so the preview can show them. The pull request opens after this.
async function reportPlaced(placed: { photo: number; path: string }[]): Promise<void> {
  if (!ISSUE || !PROGRESS_TOKEN || !placed.length) return;
  const response = await fetch(`${HEYYY}/api/progress`, {
    method: "POST",
    headers: { authorization: `Bearer ${PROGRESS_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ issue: Number(ISSUE), photos: placed.map((p) => ({ ...p, alt: photos.find((photo) => photo.n === p.photo)?.alt || undefined })) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`heyyy didn't take the photos' places: ${response.status}`);
}

const brief = await readFile(join(site, "CLAUDE.md"), "utf8").catch(() => undefined);
const photos = await sentPhotos().catch((error) => {
  console.error("Couldn't get the photos:", error instanceof Error ? error.message : "unknown error");
  return [];
});
if (photos.length) console.log(`Photos: ${photos.map((photo) => `${photo.n}.${photo.kind} "${photo.alt}"`).join("; ")}`);
const result = await answerRequest({
  files: diskSite(site),
  brain: workersBrain(ai),
  check: siteCheck(site),
  request: REQUEST,
  brief,
  onNote,
  photos,
});
// A change whose photos heyyy can't show isn't ready: the preview would be missing them.
let failed: string | null = null;
if (result.kind === "done") await reportPlaced(result.photos).catch((error) => (failed = error instanceof Error ? error.message : "unknown error"));

const answer =
  failed !== null
    ? { done: false, reason: "heyyy couldn't get your photos ready. Please try again in a minute.", error: true }
    : result.kind === "done"
      ? { done: true, type: result.type, summary: result.summary, message: result.message, photos: result.photos }
      : { done: false, reason: result.reason, error: result.kind === "error" };
if (failed) console.error(failed);
await writeFile(resultFile, JSON.stringify(answer));
console.log(result.kind === "done" ? `Done: ${result.message} (${result.changed.join(", ")})` : `Not done (${result.kind}): ${result.reason}`);
