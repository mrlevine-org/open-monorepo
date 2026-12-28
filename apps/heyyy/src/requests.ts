// Requests (#151, #162): each one is a row that a background Workflow moves through its steps, and that the
// owner's waiting page follows. Caps (#132) will count these rows; misses (#89) are the ones whose outcome is 'miss'.
import type { Database } from "./auth.ts";

export type Step = "reading" | "changing" | "checking" | "publishing" | "finished";
// "ready": a request filed as an issue (#372) was answered, and its change waits as a preview for its owner (ADR 0022).
// It stays open, and holds its site to one request at a time, until the owner decides.
export type Outcome = "done" | "miss" | "error" | "notlive" | "ready";

export interface RequestRow {
  id: string;
  site_name: string;
  owner_id: string;
  request: string;
  step: Step;
  outcome: Outcome | null;
  message: string | null;
  created_at: number;
  finished_at: number | null;
  // A split request's parts (JSON array) and the one running now, from 0 (#175); NULL when not split.
  parts: string | null;
  part: number | null;
  // When the current try began (Try again, #377); NULL for the first.
  started_at: number | null;
  // When the owner's waiting page last checked in, for emailing one who has left (#455).
  seen_at: number | null;
  // For a request filed as an issue: the issue's number, what the agent is doing now, and the pull request whose
  // preview is waiting.
  issue_number: number | null;
  note: string | null;
  preview_pr: number | null;
}

// What the owner reads while a step runs.
export const STEP_LABELS: Record<Exclude<Step, "finished">, string> = {
  reading: "Reading your site",
  changing: "Making the change",
  checking: "Checking everyone can read it",
  publishing: "Putting it live",
};

// A request still "running" after this long died with its Workflow; it's shown as an error.
export const STALE_MS = 10 * 60 * 1000;

export async function startRequest(db: Database, site: string, owner: string, request: string, now = Date.now()): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare("INSERT INTO requests (id, site_name, owner_id, request, step, created_at) VALUES (?, ?, ?, ?, 'reading', ?)")
    .bind(id, site, owner, request, now)
    .run();
  return id;
}

// A request filed as a GitHub issue: a running row, which the Action answering it moves along (#376, ADR 0022). It
// counts toward the day's cap and keeps its issue's number.
export async function filedRequest(db: Database, site: string, owner: string, request: string, issueNumber: number, now = Date.now(), id: string = crypto.randomUUID()): Promise<string> {
  await db
    .prepare("INSERT INTO requests (id, site_name, owner_id, request, step, note, created_at, issue_number) VALUES (?, ?, ?, ?, 'reading', 'Sent to heyyy', ?, ?)")
    .bind(id, site, owner, request, now, issueNumber)
    .run();
  return id;
}

// The request an issue was filed for, while the Action is working on it or its owner hasn't decided yet.
export async function filedByIssue(db: Database, issue: number): Promise<RequestRow | null> {
  return db.prepare("SELECT * FROM requests WHERE issue_number = ? AND (outcome IS NULL OR outcome = 'ready') ORDER BY created_at DESC LIMIT 1").bind(issue).first<RequestRow>();
}

const MAX_NOTE = 120;

// What the Action reports about an issue's request (#376). Only a request still running (or, for a retry, waiting) moves.
export type Progress =
  | { note: string }
  | { ready: { pr: number; message?: string } }
  // Mr. Levine's fix (#375) is up as the preview: only a change he was asked to help with moves.
  | { fixed: { pr: number } }
  | { live: true }
  | { end: { outcome: "miss" | "error"; message: string } };

// The note a waiting change gets when its owner taps Make it live (#374), until the live workflow reports back.
export const APPROVED_NOTE = "Putting it live";

// Marks a waiting change as approved. False if it isn't waiting, or was approved already (a double tap).
export async function approveRequest(db: Database, id: string): Promise<boolean> {
  const updated = await db.prepare("UPDATE requests SET note = ? WHERE id = ? AND outcome = 'ready' AND note IS NULL").bind(APPROVED_NOTE, id).run();
  return updated.meta.changes === 1;
}

// The note a waiting change with photos gets when its owner taps Make it live (#637, ADR 0023), until Mr. Levine says
// OK or Not OK. The site stays held to this one request meanwhile.
export const REVIEW_NOTE = "Waiting for Mr. Levine to check your photos";

// Holds a waiting change for Mr. Levine's check, keyed by the hash of his one-time link. False if it isn't waiting,
// or was approved, sent back or held already (a double tap).
export async function holdForReview(db: Database, id: string, hash: string): Promise<boolean> {
  const updated = await db.prepare("UPDATE requests SET note = ?, review_hash = ? WHERE id = ? AND outcome = 'ready' AND note IS NULL").bind(REVIEW_NOTE, hash, id).run();
  return updated.meta.changes === 1;
}

// Puts a hold whose text couldn't be sent back to waiting.
export async function undoReview(db: Database, id: string): Promise<void> {
  await db.prepare("UPDATE requests SET note = NULL, review_hash = NULL WHERE id = ? AND outcome = 'ready' AND note = ?").bind(id, REVIEW_NOTE).run();
}

// The change waiting for the check that this link's hash belongs to. A used link finds nothing.
export async function requestForReview(db: Database, hash: string): Promise<RequestRow | null> {
  return db.prepare("SELECT * FROM requests WHERE review_hash = ? AND outcome = 'ready' AND note = ?").bind(hash, REVIEW_NOTE).first<RequestRow>();
}

// OK: the change is approved, once. The link stays good until the label is on (see finishReview).
export async function okReview(db: Database, id: string): Promise<boolean> {
  const updated = await db.prepare("UPDATE requests SET note = ? WHERE id = ? AND outcome = 'ready' AND note = ?").bind(APPROVED_NOTE, id, REVIEW_NOTE).run();
  return updated.meta.changes === 1;
}

// The approval couldn't be sent: back to waiting for his check, so the link can be tapped again.
export async function undoOk(db: Database, id: string): Promise<void> {
  await db.prepare("UPDATE requests SET note = ? WHERE id = ? AND outcome = 'ready' AND note = ?").bind(REVIEW_NOTE, id, APPROVED_NOTE).run();
}

export async function finishReview(db: Database, id: string): Promise<void> {
  await db.prepare("UPDATE requests SET review_hash = NULL WHERE id = ?").bind(id).run();
}

// Not OK: the request ends, and its owner reads why. False if it isn't waiting for his check.
export async function declineReview(db: Database, id: string, message: string, now = Date.now()): Promise<boolean> {
  const updated = await db
    .prepare("UPDATE requests SET step = 'finished', outcome = 'miss', message = ?, note = NULL, review_hash = NULL, finished_at = ? WHERE id = ? AND outcome = 'ready' AND note = ?")
    .bind(message, now, id, REVIEW_NOTE)
    .run();
  return updated.meta.changes === 1;
}

// What starts the comment heyyy puts on a request's issue for Try again; the again workflow looks for it.
export const TRY_AGAIN = "Try again. The owner's note is in heyyy.";

// Try again (#377): a waiting change goes back to the agent, running again from reading. It counts toward today's
// cap (see caps.ts). False if it isn't waiting, or was approved or sent back already (a double tap).
export async function retryRequest(db: Database, id: string, ownerId: string, now = Date.now(), note: string | null = null): Promise<boolean> {
  const updated = await db
    .prepare("UPDATE requests SET step = 'reading', outcome = NULL, message = NULL, note = 'Sent to heyyy', started_at = ? WHERE id = ? AND outcome = 'ready' AND note IS NULL")
    .bind(now, id)
    .run();
  if (updated.meta.changes !== 1) return false;
  await db.prepare("INSERT INTO retries (request_id, owner_id, created_at, note) VALUES (?, ?, ?, ?)").bind(id, ownerId, now, note).run();
  return true;
}

// The owner's words for the request Action, by its issue (#1166): what they asked, and their note when this is a try again.
// Null unless the Action is working on it now.
export async function wordsFor(db: Database, issue: number): Promise<{ request: string; note: string | null } | null> {
  const row = await db
    .prepare("SELECT request, (SELECT note FROM retries WHERE request_id = requests.id AND created_at = requests.started_at) AS note FROM requests WHERE issue_number = ? AND outcome IS NULL ORDER BY created_at DESC LIMIT 1")
    .bind(issue)
    .first<{ request: string; note: string | null }>();
  return row && { request: row.request, note: row.note };
}

// Those words as the agent reads them.
export const askOf = ({ request, note }: { request: string; note: string | null }): string =>
  note === null
    ? request
    : `${request}\n\nThe site already has the change you made for that request. The owner looked at it and asked for it to be different. Change it as their note says, and keep what they didn't mention. Their note:\n${note}`;

// Puts a try that couldn't be sent back to waiting, and takes its count off today's cap.
export async function undoRetry(db: Database, id: string, now: number): Promise<void> {
  await db.prepare("UPDATE requests SET step = 'finished', outcome = 'ready', note = NULL, started_at = NULL WHERE id = ? AND outcome IS NULL").bind(id).run();
  await db.prepare("DELETE FROM retries WHERE request_id = ? AND created_at = ?").bind(id, now).run();
}

// The note a waiting change gets when its owner taps Get help (#375), until Mr. Levine's fix is up as its preview.
export const HELP_NOTE = "Mr. Levine is looking at your change";

// What starts the comment heyyy puts on a request's issue for Get help.
export const GET_HELP = "Get help. The owner's note is in heyyy.";

// Marks a waiting change as sent to Mr. Levine, and keeps what the owner said as its message until his fix is up (#1166).
// False if it isn't waiting, or already approved, sent back or sent to him.
export async function helpRequest(db: Database, id: string, said: string): Promise<boolean> {
  const updated = await db.prepare("UPDATE requests SET note = ?, message = ? WHERE id = ? AND outcome = 'ready' AND note IS NULL").bind(HELP_NOTE, said, id).run();
  return updated.meta.changes === 1;
}

// Puts a Get help that couldn't be sent back to waiting.
export async function undoHelp(db: Database, id: string): Promise<void> {
  await db.prepare("UPDATE requests SET note = NULL, message = NULL WHERE id = ? AND outcome = 'ready' AND note = ?").bind(id, HELP_NOTE).run();
}

// Where a request filed as an issue is, for its waiting page.
export type FiledState = "working" | "ready" | "approved" | "reviewing" | "helping" | "finished";

export function filedState(row: RequestRow, now = Date.now()): FiledState {
  if (row.outcome === "ready") return row.note === APPROVED_NOTE ? "approved" : row.note === REVIEW_NOTE ? "reviewing" : row.note === HELP_NOTE ? "helping" : "ready";
  return result(row, now) ? "finished" : "working";
}

// Returns false when no running request has that issue.
export async function reportProgress(db: Database, issue: number, progress: Progress, now = Date.now()): Promise<boolean> {
  // Notes and a preview come while the agent works; going live, or failing to, also after the owner approved.
  // A fix of Mr. Levine's (#375) is ready again when its new preview is up: that's a waiting change getting help.
  const helping = `(outcome = 'ready' AND note = '${HELP_NOTE}')`;
  const where = "note" in progress ? "outcome IS NULL" : "ready" in progress ? `(outcome IS NULL OR ${helping})` : "fixed" in progress ? helping : "(outcome IS NULL OR outcome = 'ready')";
  const row = await db.prepare(`SELECT id FROM requests WHERE issue_number = ? AND ${where}`).bind(issue).first<{ id: string }>();
  if (!row) return false;
  if ("note" in progress) {
    await db.prepare("UPDATE requests SET note = ? WHERE id = ? AND outcome IS NULL").bind(progress.note.replace(/\s+/g, " ").trim().slice(0, MAX_NOTE), row.id).run();
  } else if ("fixed" in progress) {
    await db.prepare("UPDATE requests SET step = 'finished', outcome = 'ready', note = NULL, message = NULL, preview_pr = ? WHERE id = ?").bind(progress.fixed.pr, row.id).run();
  } else if ("ready" in progress) {
    // A try that couldn't make the change says so, and the change that was already waiting stays (#377).
    const said = progress.ready.message?.replace(/\s+/g, " ").trim().slice(0, 300) || null;
    await db.prepare(`UPDATE requests SET step = 'finished', outcome = 'ready', note = NULL, message = ?, preview_pr = ? WHERE id = ? AND (outcome IS NULL OR (outcome = 'ready' AND note = '${HELP_NOTE}'))`).bind(said, progress.ready.pr, row.id).run();
  } else if ("live" in progress) {
    await db
      .prepare("UPDATE requests SET step = 'finished', outcome = 'done', message = 'Your change is live. It can take a minute to show everywhere.', note = NULL, finished_at = ? WHERE id = ?")
      .bind(now, row.id)
      .run();
  } else {
    await db
      .prepare("UPDATE requests SET step = 'finished', outcome = ?, message = ?, note = NULL, finished_at = ? WHERE id = ?")
      .bind(progress.end.outcome, progress.end.message.replace(/\s+/g, " ").trim().slice(0, 300), now, row.id)
      .run();
  }
  return true;
}

export async function getRequest(db: Database, id: string): Promise<RequestRow | null> {
  return db.prepare("SELECT * FROM requests WHERE id = ?").bind(id).first<RequestRow>();
}

// The site's request still running (#227), if any: a site runs one at a time, because every request works in the
// same Sandbox folder. One past STALE_MS died with its Workflow, so it no longer blocks.
export async function runningRequest(db: Database, site: string, now = Date.now()): Promise<RequestRow | null> {
  return db
    .prepare("SELECT * FROM requests WHERE site_name = ? AND ((outcome IS NULL AND COALESCE(started_at, created_at) > ?) OR outcome = 'ready') ORDER BY created_at DESC LIMIT 1")
    .bind(site, now - STALE_MS)
    .first<RequestRow>();
}

export async function setStep(db: Database, id: string, step: Exclude<Step, "finished">): Promise<void> {
  // Never move a finished request back to running.
  await db.prepare("UPDATE requests SET step = ? WHERE id = ? AND outcome IS NULL").bind(step, id).run();
}

// Starts the next part of a split request: its steps begin again from reading (#175).
export async function setPart(db: Database, id: string, parts: string[], part: number): Promise<void> {
  await db.prepare("UPDATE requests SET parts = ?, part = ?, step = 'reading' WHERE id = ? AND outcome IS NULL").bind(JSON.stringify(parts), part, id).run();
}

// "Part 2 of 3: Make the colors warmer", for the waiting page; null when the request wasn't split.
export function partLabel(row: RequestRow): string | null {
  if (!row.parts || row.part === null) return null;
  try {
    const parts = JSON.parse(row.parts) as unknown;
    if (!Array.isArray(parts) || parts.length < 2 || typeof parts[row.part] !== "string") return null;
    return `Part ${row.part + 1} of ${parts.length}: ${parts[row.part]}`;
  } catch {
    return null;
  }
}

export async function finishRequest(db: Database, id: string, outcome: Outcome, message: string, now = Date.now()): Promise<void> {
  await db
    .prepare("UPDATE requests SET step = 'finished', outcome = ?, message = ?, finished_at = ? WHERE id = ? AND outcome IS NULL")
    .bind(outcome, message, now, id)
    .run();
}

// Finished, or given up on: what the site page's banner should say.
export function result(row: RequestRow, now = Date.now()): { outcome: Exclude<Outcome, "ready">; message: string } | null {
  if (row.outcome === "ready") return null;
  if (row.outcome) return { outcome: row.outcome, message: row.message ?? "" };
  if (now - (row.started_at ?? row.created_at) > STALE_MS) return { outcome: "error", message: "heyyy stopped partway through. Please try again." };
  return null;
}
