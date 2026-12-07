// A student's Canvas planner becomes items (#330), copied from the old app's src/integrations/canvas/pull.ts and
// `syncPulledEvents` (src/core/store.ts) for the new `items` and `sources` tables. Off until cutover (ADR 0003): nothing
// calls it, and the Worker has no Canvas secrets, until the old Worker stops.
//
// Everything ahead the planner shows, with no item cap, but announcements, which are parked until a student asks
// (decided 2026-10-28). Each pull's item count is saved. Submitted, excused or graded items are done, and done items never
// show. Canvas's own checkbox is ignored, so a stray tick never hides a deadline. A teacher's redo request reopens an item,
// even a done one (all decided 2026-10-29; fields checked against Canvas's lib/api/v1/planner_item.rb and
// app/models/submission.rb). Items in classes, groups or types the person hid are skipped, so they never come back. A
// single hidden item is saved flagged hidden, so "show club fair" knows its name (decided 2026-10-29).
import { accessToken, type CanvasSecrets, type CanvasSource, classLabel, type Course, ConnectionBroken, type Group, KIND, TIMEOUT_MS, USER_AGENT } from "./canvas.ts";
import { withLabels } from "./labels.ts";
import { type BatchDb, DEFAULT_TIME_ZONE } from "./list.ts";
import { plainLine } from "./plainText.ts";
import { localDate, localToUtc } from "./time.ts";

const SKIPPED_TYPES = new Set(["announcement"]);
// Pages of 100. Not a product limit: only a runaway guard (5,000 items), which no real student comes near. A pull that
// stops here is saved as stopped.
const MAX_PAGES = 50;
const UNTITLED = "Untitled";
// Items per query: a student's whole pull is a few queries, not one per item, so a queue batch of 50 lists stays under
// D1's 1,000 queries per run however many assignments they have.
const SYNC_CHUNK = 500;

// What a person hid: classes and groups by Canvas ID, types by name, single items by ID (`people.muted`).
export interface Muted {
  classes?: number[];
  groups?: number[];
  types?: string[];
  events?: (number | string)[];
}

export interface PulledItem {
  externalId: string;
  title: string;
  course: string | null;
  dateTime: Date;
  allDay: boolean;
  done: boolean;
  reopened?: boolean; // Canvas took it back (a redo request): not done, even if it was done before
  hidden?: boolean; // the person hid this one item: saved, but never listed
}

// Pulls one person's Canvas items into `items`, and the pull's stats onto their source. Throws ConnectionBroken when
// Canvas refused our login (see canvas.ts); any other error means Canvas didn't answer, and the list says so.
export async function pullItems(db: BatchDb, source: CanvasSource, secrets: CanvasSecrets, now: Date, fetcher: typeof fetch = fetch): Promise<void> {
  const [person] = await db.all<{ timeZone: string | null; muted: string }>("SELECT timeZone, muted FROM people WHERE id = ?", source.personId);
  if (!person) throw new Error(`no person ${source.personId}`);
  const timeZone = person.timeZone ?? DEFAULT_TIME_ZONE;
  const muted: Muted = JSON.parse(person.muted);
  const token = await accessToken(db, source, secrets, now, fetcher);
  const api = (path: string) => canvasGet(source.domain, path, token, fetcher);

  const enrolled = ((await api("/api/v1/courses?per_page=100&enrollment_state=active")).items as CanvasCourse[]).map((course) => ({
    id: Number(course.id),
    code: course.course_code || course.name,
    name: course.name,
  }));
  // The person's groups, so "hide my bio study group" can find one. Not needed for the list itself, so a failure here
  // keeps the groups saved last time instead of stopping the pull.
  const groups = await api("/api/v1/users/self/groups?per_page=100").then(
    (answer) => (answer.items as CanvasGroup[]).map((group) => ({ id: Number(group.id), name: group.name })),
    (error) => void console.warn(`Canvas groups for ${source.personId} at ${source.domain}: ${error instanceof Error ? error.message : String(error)}`),
  );
  // With no end date, Canvas returns everything up to 10 years ahead (its planner_controller.rb).
  const planner = await api(`/api/v1/planner/items?${new URLSearchParams({ start_date: now.toISOString(), per_page: "100" })}`);
  const items = planner.items as PlannerItem[];
  const kept = items.filter((item) => !SKIPPED_TYPES.has(item.plannable_type) && item.plannable_date && !inHiddenGroup(item, muted));
  // Labels once the items are known: only classes with items ahead are compared for look-alikes.
  const listed = new Set(kept.filter((item) => item.course_id).map((item) => Number(item.course_id)));
  const courses = new Map(withLabels(source.domain, enrolled, listed).map((course) => [String(course.id), course]));

  const pulled: PulledItem[] = [];
  for (const item of kept) {
    // Canvas starts an all-day event at midnight; ours end at 23:59 that day, so it isn't deleted as its day begins.
    const allDay = item.plannable?.all_day === true;
    const start = new Date(item.plannable_date);
    const submissions = item.submissions || {};
    const course = item.course_id ? courses.get(String(item.course_id)) : undefined;
    pulled.push({
      externalId: externalIdOf(item),
      title: item.plannable?.title?.trim() || "Canvas item",
      course: course ? classLabel(course) : null,
      dateTime: allDay ? localToUtc(`${localDate(start, timeZone)}T23:59`, timeZone) : start,
      allDay,
      done: Boolean((submissions.submitted || submissions.excused || submissions.graded) && !submissions.redo_request),
      reopened: Boolean(submissions.redo_request),
      hidden: isHiddenItem(item, muted),
    });
  }
  await db.batch([
    ...syncStatements(source.personId, mergeCopies(pulled), { from: now, complete: !planner.stopped }),
    statsStatement(source.personId, { at: now, items: items.length, stopped: planner.stopped, courses: [...courses.values()], groups: groups ?? undefined }),
  ]);
  if (planner.stopped) console.error(`Canvas pull for ${source.personId} at ${source.domain} stopped at ${MAX_PAGES} pages`);
}

// Whether the person hid this item's class, group or type, matched the way the old app matched its skip lists
// (lib/controllers/message, 2026-10-29): by course ID, group ID or item type.
function inHiddenGroup(item: PlannerItem, muted: Muted): boolean {
  return (
    !!muted.types?.includes(item.plannable_type) ||
    (item.course_id !== undefined && !!muted.classes?.includes(Number(item.course_id))) ||
    (item.group_id !== undefined && !!muted.groups?.includes(Number(item.group_id)))
  );
}

// Whether the person hid this one item: by the old app's bare plannable_id, or our external ID.
function isHiddenItem(item: PlannerItem, muted: Muted): boolean {
  const id = Number(item.plannable_id);
  return !!muted.events?.some((hidden) => hidden === id || hidden === externalIdOf(item));
}

// A cross-listed class gives each section its own copy of an item, with the same title, time and class (a partner-school list
// showed one twice on move day, 2026-11-02). Copies become one item, done if any copy is done (the student submits to
// one), under the lowest ID so it's the same item every pull. The extra copy already saved goes, as no longer pulled.
function mergeCopies(items: PulledItem[]): PulledItem[] {
  const byKey = new Map<string, PulledItem>();
  const sorted = [...items].sort((a, b) => a.externalId.localeCompare(b.externalId, "en", { numeric: true }));
  for (const item of sorted) {
    const key = `${item.title.toLowerCase()}|${item.dateTime.toISOString()}|${item.course}`;
    const kept = byKey.get(key);
    if (!kept) byKey.set(key, { ...item });
    else {
      kept.done ||= item.done;
      kept.reopened ||= item.reopened;
      kept.hidden ||= item.hidden;
    }
  }
  return [...byKey.values()];
}

// e.g. "assignment:123": Canvas IDs are only unique within a type.
function externalIdOf(item: PlannerItem): string {
  return `${item.plannable_type}:${item.plannable_id}`;
}

// Makes the person's Canvas items from `from` on match a fresh pull: new items are added, changed ones updated (unchanged
// ones aren't written at all), and ones no longer there removed. A pull that stopped before reading everything
// (`complete` false) removes nothing, since the missing ones may just be unread. Done stays done once it's done here, so
// a pull never undoes a person's "done". Run all or nothing with the stats.
function syncStatements(personId: string, items: PulledItem[], { from, complete }: { from: Date; complete: boolean }) {
  const statements: { sql: string; params: (string | number | null)[] }[] = [];
  for (let i = 0; i < items.length; i += SYNC_CHUNK) {
    const rows = items.slice(i, i + SYNC_CHUNK).map((item) => ({
      id: crypto.randomUUID(),
      title: plainLine(item.title, UNTITLED),
      dateTime: item.dateTime.toISOString(),
      done: item.done ? 1 : 0,
      allDay: item.allDay ? 1 : 0,
      externalId: item.externalId,
      course: plainLine(item.course, null),
      hidden: item.hidden ? 1 : 0,
    }));
    statements.push({
      // "WHERE true" lets SQLite tell the upsert's ON CONFLICT from a join.
      sql: `INSERT INTO items (id, personId, title, dateTime, source, done, allDay, externalId, course, hidden)
          SELECT json_extract(value, '$.id'), ?, json_extract(value, '$.title'), json_extract(value, '$.dateTime'), ?,
            json_extract(value, '$.done'), json_extract(value, '$.allDay'), json_extract(value, '$.externalId'), json_extract(value, '$.course'),
            json_extract(value, '$.hidden')
          FROM json_each(?) WHERE true
          ON CONFLICT (personId, source, externalId) WHERE externalId IS NOT NULL DO UPDATE SET title = excluded.title,
            dateTime = excluded.dateTime, allDay = excluded.allDay, course = excluded.course, done = MAX(items.done, excluded.done),
            hidden = excluded.hidden
          WHERE items.title IS NOT excluded.title OR items.dateTime IS NOT excluded.dateTime OR items.allDay IS NOT excluded.allDay
            OR items.course IS NOT excluded.course OR excluded.done > items.done OR items.hidden IS NOT excluded.hidden`,
      params: [personId, KIND, JSON.stringify(rows)],
    });
  }
  // Done is never undone by a pull, except when Canvas takes an item back (a teacher's redo request, 2026-10-29), which
  // outranks an earlier done from Canvas or the person's text.
  const reopened = items.filter((item) => item.reopened).map((item) => item.externalId);
  if (reopened.length) {
    statements.push({
      sql: "UPDATE items SET done = 0 WHERE personId = ? AND source = ? AND done = 1 AND externalId IN (SELECT value FROM json_each(?))",
      params: [personId, KIND, JSON.stringify(reopened)],
    });
  }
  if (complete) {
    statements.push({
      sql: "DELETE FROM items WHERE personId = ? AND source = ? AND externalId IS NOT NULL AND dateTime >= ? AND externalId NOT IN (SELECT value FROM json_each(?))",
      params: [personId, KIND, from.toISOString(), JSON.stringify(items.map((item) => item.externalId))],
    });
  }
  return statements;
}

function statsStatement(personId: string, stats: { at: Date; items: number; stopped: boolean; courses: Course[]; groups?: Group[] }) {
  return {
    sql: "UPDATE sources SET lastPullAt = ?, lastPullItems = ?, lastPullStopped = ?, courses = ?, groups = COALESCE(?, groups) WHERE personId = ? AND kind = ?",
    params: [
      stats.at.toISOString(),
      stats.items,
      stats.stopped ? 1 : 0,
      JSON.stringify(
        stats.courses.map((course) => ({
          ...course,
          code: plainLine(course.code, UNTITLED),
          name: plainLine(course.name, UNTITLED),
          ...(course.label && { label: plainLine(course.label, UNTITLED) }),
        })),
      ),
      stats.groups ? JSON.stringify(stats.groups.map((group) => ({ ...group, name: plainLine(group.name, UNTITLED) }))) : null,
      personId,
      KIND,
    ],
  };
}

// One Canvas API list, following its "next" links (Canvas pages lists by the Link header). `stopped` says it hit the page
// guard with more still to read.
async function canvasGet(domain: string, path: string, token: string, fetcher: typeof fetch): Promise<{ items: unknown[]; stopped: boolean }> {
  const results: unknown[] = [];
  let url: string | null = `https://${domain}${path}`;
  for (let page = 0; url; page++) {
    if (page === MAX_PAGES) return { items: results, stopped: true };
    const response = await fetcher(url, { headers: { Authorization: `Bearer ${token}`, "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    // Canvas answers 401 for a deleted or expired token, and for one whose key the school turned off (its OAuth docs).
    // Tokens are refreshed a minute before Canvas's hour runs out, so a 401 here means the token was revoked.
    if (response.status === 401) throw new ConnectionBroken(`Canvas ${new URL(url).pathname}: 401`);
    // The start of Canvas's answer, tags removed, says why (its error pages never hold a token), so the next refusal
    // explains itself.
    if (!response.ok) {
      const why = (await response.text()).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
      throw new Error(`Canvas ${new URL(url).pathname}: ${response.status} ${why}`);
    }
    results.push(...((await response.json()) as unknown[]));
    url = response.headers.get("Link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
    if (url && new URL(url).hostname !== domain) url = null; // the token only ever goes to the person's own school
  }
  return { items: results, stopped: false };
}

// The fields used from Canvas's answers (its Courses and Planner API docs).
interface CanvasCourse {
  id: number | string;
  name: string;
  course_code?: string;
}

interface CanvasGroup {
  id: number | string;
  name: string;
}

interface PlannerItem {
  plannable_id: number | string;
  plannable_type: string; // "assignment", "quiz", "discussion_topic", "calendar_event", "planner_note", "announcement", ...
  plannable_date: string; // UTC ISO: the due date, or when it happens
  course_id?: number | string; // with context_type "Course"
  group_id?: number | string; // with context_type "Group" (Canvas's lib/api/v1/context.rb)
  plannable?: { title?: string; all_day?: boolean };
  submissions?: false | { submitted?: boolean; excused?: boolean; graded?: boolean; redo_request?: boolean };
}
