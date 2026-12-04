// A site's changes (#155): each commit heyyy made for a request, newest first. Undo (#133) reverts `commit_sha`.
import type { Database } from "./auth.ts";

export interface ChangeRecord {
  summary: string;
  subject: string | null;
  created_at: number;
}

// A change with the id Undo needs.
export interface ChangeRef extends ChangeRecord {
  id: number;
  commit_sha: string;
}

export const RECENT = 5;

export async function recordChange(db: Database, site: string, request: string, summary: string, commit: string, subject: string, now = Date.now(), requestId: string | null = null): Promise<void> {
  await db
    .prepare("INSERT INTO changes (site_name, request, summary, commit_sha, subject, created_at, request_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(site, request, summary, commit, subject, now, requestId)
    .run();
}

export async function recentChanges(db: Database, site: string, limit = RECENT): Promise<ChangeRecord[]> {
  const { results } = await db
    .prepare("SELECT summary, subject, created_at FROM changes WHERE site_name = ? AND undone_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ?")
    .bind(site, limit)
    .all<ChangeRecord>();
  return results;
}

// The changes a request made that can still be undone, in the order they were made (#133).
export async function changesOfRequest(db: Database, site: string, requestId: string): Promise<ChangeRef[]> {
  const { results } = await db
    .prepare("SELECT id, summary, subject, commit_sha, created_at FROM changes WHERE site_name = ? AND request_id = ? AND undone_at IS NULL ORDER BY id")
    .bind(site, requestId)
    .all<ChangeRef>();
  return results;
}

// Takes a change for undoing, once: false when it isn't this site's, or someone already undid it. `releaseUndo`
// gives it back when the undo didn't work.
export async function claimUndo(db: Database, site: string, id: number, now = Date.now()): Promise<ChangeRef | null> {
  const change = await db
    .prepare("SELECT id, summary, subject, commit_sha, created_at FROM changes WHERE id = ? AND site_name = ? AND undone_at IS NULL")
    .bind(id, site)
    .first<ChangeRef>();
  if (!change) return null;
  const { meta } = await db.prepare("UPDATE changes SET undone_at = ? WHERE id = ? AND undone_at IS NULL").bind(now, id).run();
  return meta.changes === 1 ? change : null;
}

export async function releaseUndo(db: Database, id: number): Promise<void> {
  await db.prepare("UPDATE changes SET undone_at = NULL WHERE id = ?").bind(id).run();
}

// How a change reads on the site page (ADR 0015): its commit line without the type, "Add an About page".
// Changes from before commit lines were kept show their summary.
export function changeLine(change: ChangeRecord): string {
  const line = change.subject?.replace(/^[a-z]+: /, "").trim();
  return line ? line.charAt(0).toUpperCase() + line.slice(1) : change.summary;
}

// "just now", "5 minutes ago", "3 hours ago", "yesterday", "4 days ago", then the date.
export function ago(then: number, now = Date.now()): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(then).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
}
