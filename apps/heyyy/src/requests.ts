// Requests (#151, #162): each one is a row that a background Workflow moves through its steps, and that the
// owner's waiting page follows. Caps (#132) will count these rows; misses (#89) are the ones whose outcome is 'miss'.
import type { Database } from "./auth.ts";

export type Step = "reading" | "changing" | "checking" | "publishing" | "finished";
// "sent": filed as a public GitHub issue for Claude Code to handle (#372, ADR 0020); the issue says how it went (#376).
export type Outcome = "done" | "miss" | "error" | "notlive" | "sent";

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

// A request filed as a GitHub issue: one finished row, so it counts toward the day's cap and keeps its issue's number.
export async function filedRequest(db: Database, site: string, owner: string, request: string, issueNumber: number, now = Date.now()): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare("INSERT INTO requests (id, site_name, owner_id, request, step, outcome, message, created_at, finished_at, issue_number) VALUES (?, ?, ?, ?, 'finished', 'sent', ?, ?, ?, ?)")
    .bind(id, site, owner, request, `Request #${issueNumber}`, now, now, issueNumber)
    .run();
  return id;
}

export async function getRequest(db: Database, id: string): Promise<RequestRow | null> {
  return db.prepare("SELECT * FROM requests WHERE id = ?").bind(id).first<RequestRow>();
}

// The site's request still running (#227), if any: a site runs one at a time, because every request works in the
// same Sandbox folder. One past STALE_MS died with its Workflow, so it no longer blocks.
export async function runningRequest(db: Database, site: string, now = Date.now()): Promise<RequestRow | null> {
  return db
    .prepare("SELECT * FROM requests WHERE site_name = ? AND outcome IS NULL AND created_at > ? ORDER BY created_at DESC LIMIT 1")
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
export function result(row: RequestRow, now = Date.now()): { outcome: Outcome; message: string } | null {
  if (row.outcome) return { outcome: row.outcome, message: row.message ?? "" };
  if (now - row.created_at > STALE_MS) return { outcome: "error", message: "heyyy stopped partway through. Please try again." };
  return null;
}
