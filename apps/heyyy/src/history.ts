// A site's changes (#155): each commit heyyy made for a request, newest first. Undo (#133) reverts `commit_sha`.
import type { Database } from "./auth.ts";

export interface ChangeRecord {
  summary: string;
  subject: string | null;
  created_at: number;
}

export const RECENT = 5;

export async function recordChange(db: Database, site: string, request: string, summary: string, commit: string, subject: string, now = Date.now()): Promise<void> {
  await db
    .prepare("INSERT INTO changes (site_name, request, summary, commit_sha, subject, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(site, request, summary, commit, subject, now)
    .run();
}

export async function recentChanges(db: Database, site: string, limit = RECENT): Promise<ChangeRecord[]> {
  const { results } = await db
    .prepare("SELECT summary, subject, created_at FROM changes WHERE site_name = ? ORDER BY created_at DESC, id DESC LIMIT ?")
    .bind(site, limit)
    .all<ChangeRecord>();
  return results;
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
