// A site's Up next (#176, ADR 0012): the parts of a request beyond the first three. They wait in the brief's Up next
// section and here, are offered first among the site page's options, and leave the list when their change is done.
import type { Database } from "./auth.ts";
import type { Option } from "./click-quiz.ts";

// The most kept; the same limit as a split request's parts, so none that were kept are dropped here.
export const MAX_UP_NEXT = 10;
// The most shown at once, so the AI's own ideas still fit among the quiz's four options.
const SHOWN = 2;
const MAX_OPTIONS = 4;

export async function upNextFor(db: Database, name: string): Promise<string[]> {
  const row = await db.prepare("SELECT up_next FROM sites WHERE name = ?").bind(name).first<{ up_next: string | null }>();
  if (!row?.up_next) return [];
  try {
    const items = JSON.parse(row.up_next) as unknown;
    return Array.isArray(items) ? items.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
  } catch {
    return [];
  }
}

export async function saveUpNext(db: Database, name: string, items: string[]): Promise<void> {
  await db.prepare("UPDATE sites SET up_next = ? WHERE name = ?").bind(items.length ? JSON.stringify(items) : null, name).run();
}

// The list after a request: without the item the owner tapped (it's being done), with the new extras last, no
// repeats, at most MAX_UP_NEXT.
export function nextUpNext(current: string[], tapped: string | null, extras: string[]): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const item of [...current.filter((item) => item !== tapped), ...extras]) {
    if (seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    items.push(item);
  }
  return items.slice(0, MAX_UP_NEXT);
}

// The site page's options: Up next first, labeled as such, then the AI's ideas. The ideas keep their Recommended tag.
export function withUpNext(ideas: Option[], items: string[]): Option[] {
  const waiting = items
    .filter((item) => !ideas.some((idea) => idea.label === item))
    .slice(0, SHOWN)
    .map((label) => ({ label, description: "Up next: you asked for this earlier.", recommended: false }));
  return [...waiting, ...ideas].slice(0, MAX_OPTIONS);
}
