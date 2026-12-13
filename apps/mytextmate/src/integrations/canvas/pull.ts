import { decrypt, encrypt } from "../../core/crypto";
import { type Pull, PullFailed } from "../../core/digest";
import type { Output } from "../../core/output";
import { textUser } from "../../core/send";
import { localDate } from "../../core/schedule";
import * as store from "../../core/store";
import { localToUtc } from "../../core/time";
import { classLabel } from "../../core/format";
import { CANVAS_CLIENT_ID, RETURN, USER_AGENT } from "./connect";
import { withLabels } from "./labels";

// The daily pull (roadmap step 8, slice 4): before each digest, a connected student's Canvas planner becomes events.
// Everything ahead the planner shows, with no item cap, but announcements, which are parked until a student asks
// (decided 2026-10-28). Each pull's item count is saved, for /reflect and planner analysis.
// Submitted, excused or graded items are done, and done items never show. Canvas's own checkbox is ignored, so a stray
// tick never hides a deadline (legacy also showed ticked items for 94.5% of partner-school students). A teacher's redo request
// reopens an item, even a done one (all decided 2026-10-29; fields checked against Canvas's lib/api/v1/planner_item.rb
// and app/models/submission.rb). Graded counts since 2026-11-01, like legacy: the move's practice run found 115 graded
// items still ahead in 78 of 320 partner-school lists, crowding out real ones, and a 0 for missing work is past due, so it never
// shows anyway.
// Items in classes, groups or types the user hid (as in legacy) are skipped, so they never come back. A single hidden
// item is saved flagged hidden, so "show club fair" knows its name (decided 2026-10-29).
// Field names checked against Canvas's source (lib/api/v1/planner_item.rb, 2026-10-28): its API docs leave most out.

const INPUT = "canvas";
const SKIPPED_TYPES = new Set(["announcement"]);
// A token this close to expiring is refreshed first, so it can't run out mid-pull.
const REFRESH_EARLY_MS = 60_000;
const TIMEOUT_MS = 10_000;
// Pages of 100. Not a product limit: only a runaway guard (5,000 items), which no real student comes near. A pull
// that stops here is saved as stopped, and /reflect lists it under Broke.
const MAX_PAGES = 50;

export interface CanvasSecrets {
  clientSecret: string;
  connectionsKey: string;
}

// Canvas refused our login: the student removed MyTextMate in Canvas, or the school turned the key off or rotated it.
// Only the student can fix it, by connecting again. An outage or timeout is a plain Error, tried again next pull.
class ConnectionBroken extends Error {}

// Sent once, when a connection stops working (Canvas slice 6). "Reply canvas" instead of a link, since links last an
// hour and this often comes with the morning list (decided 2026-10-29).
const RECONNECT_TEXT = `Canvas stopped connecting to MyTextMate, so new assignments won't show up. Reply CANVAS to reconnect.`;

// `outputs` maps an output name (e.g. "Bandwidth") to the output that sends through it, for the reconnect text.
export function canvasPull(secrets: CanvasSecrets, outputs: Record<string, Output>): Pull {
  return async (db, userId, now) => {
    const connection = await store.findConnection(db, userId, INPUT);
    const user = connection && (await store.findUser(db, userId));
    // A broken connection waits for the student to reconnect: asking again only gets refused again.
    if (!connection || !user || connection.brokenAt) return;
    try {
      await pullItems(db, connection, user, secrets, now);
    } catch (error) {
      if (!(error instanceof ConnectionBroken)) throw new PullFailed("Canvas", error instanceof Error ? error.message : String(error));
      console.warn(`Canvas connection for ${userId} at ${connection.domain} stopped working: ${error.message}`);
      if (await store.markConnectionBroken(db, userId, INPUT, now)) await textUser(db, outputs, { userId, kind: "notice", body: RECONNECT_TEXT });
    }
  };
}

async function pullItems(db: D1Database, connection: store.Connection, user: store.User, secrets: CanvasSecrets, now: Date) {
  const userId = user.id;
  const token = await accessToken(db, connection, secrets, now);
  const api = (path: string) => canvasGet(connection.domain, path, token);

  const enrolled = ((await api("/api/v1/courses?per_page=100&enrollment_state=active")).items as CanvasCourse[]).map((course) => ({
    id: Number(course.id),
    code: course.course_code || course.name,
    name: course.name,
  }));
  // The student's groups, so "hide my bio study group" can find one. Not needed for the list itself, so a failure here
  // keeps the groups saved last time instead of stopping the pull.
  const groups = await api("/api/v1/users/self/groups?per_page=100").then(
    (answer) => (answer.items as CanvasGroup[]).map((group) => ({ id: Number(group.id), name: group.name })),
    (error) => void console.warn(`Canvas groups for ${userId} at ${connection.domain}: ${error instanceof Error ? error.message : String(error)}`),
  );
  // With no end date, Canvas returns everything up to 10 years ahead (its planner_controller.rb).
  const planner = await api(`/api/v1/planner/items?${new URLSearchParams({ start_date: now.toISOString(), per_page: "100" })}`);
  const items = planner.items as PlannerItem[];
  const kept = items.filter((item) => !SKIPPED_TYPES.has(item.plannable_type) && item.plannable_date && !inHiddenGroup(item, user.muted));
  // Labels once the items are known: only classes with items ahead are compared for look-alikes.
  const listed = new Set(kept.filter((item) => item.course_id).map((item) => Number(item.course_id)));
  const courses = new Map(withLabels(connection.domain, enrolled, listed).map((course) => [String(course.id), course]));

  const pulled: store.PulledEvent[] = [];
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
      dateTime: allDay ? localToUtc(`${localDate(start, user.timeZone)}T23:59`, user.timeZone) : start,
      allDay,
      done: Boolean((submissions.submitted || submissions.excused || submissions.graded) && !submissions.redo_request),
      reopened: Boolean(submissions.redo_request),
      hidden: isHiddenItem(item, user.muted),
    });
  }
  await store.syncPulledEvents(db, userId, INPUT, mergeCopies(pulled), { from: now, complete: !planner.stopped });
  await store.savePullStats(db, userId, INPUT, { at: now, items: items.length, stopped: planner.stopped, courses: [...courses.values()], groups: groups ?? undefined });
  if (planner.stopped) console.error(`Canvas pull for ${userId} at ${connection.domain} stopped at ${MAX_PAGES} pages`);
}

// Whether the user hid this item's class, group or type, matched the way legacy matched its skip lists
// (lib/controllers/message, 2026-10-29): by course ID, group ID or item type.
function inHiddenGroup(item: PlannerItem, muted: store.Muted): boolean {
  return (
    !!muted.types?.includes(item.plannable_type) ||
    (item.course_id !== undefined && !!muted.classes?.includes(Number(item.course_id))) ||
    (item.group_id !== undefined && !!muted.groups?.includes(Number(item.group_id)))
  );
}

// Whether the user hid this one item: by legacy's bare plannable_id, or our external ID.
function isHiddenItem(item: PlannerItem, muted: store.Muted): boolean {
  const id = Number(item.plannable_id);
  return !!muted.events?.some((hidden) => hidden === id || hidden === externalIdOf(item));
}

// A cross-listed class gives each section its own copy of an item, with the same title, time and class (a partner-school list
// showed one twice on move day, 2026-11-02). Copies become one item, done if any copy is done (the student submits to
// one), under the lowest ID so it's the same item every pull. The extra copy already saved goes, as no longer pulled.
function mergeCopies(items: store.PulledEvent[]): store.PulledEvent[] {
  const byKey = new Map<string, store.PulledEvent>();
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

// The saved access token, or a fresh one from the refresh token when it's about to run out (Canvas's last an hour).
async function accessToken(db: D1Database, connection: store.Connection, { clientSecret, connectionsKey }: CanvasSecrets, now: Date): Promise<string> {
  const expiresAt = connection.expiresAt ? new Date(connection.expiresAt).getTime() : Infinity;
  if (expiresAt - REFRESH_EARLY_MS > now.getTime()) return decrypt(connectionsKey, connection.accessToken);
  if (!connection.refreshToken) throw new Error("Canvas token expired, and there's no refresh token");

  const response = await fetch(`https://${connection.domain}/login/oauth2/token`, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: CANVAS_CLIENT_ID,
      client_secret: clientSecret,
      redirect_uri: RETURN, // required for a refresh too (Canvas's OAuth2 docs)
      refresh_token: await decrypt(connectionsKey, connection.refreshToken),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // Checked against Canvas's source (lib/canvas/oauth/request_error.rb, 2026-10-29): a revoked or unknown refresh token
  // is 400 "invalid_grant", and a deleted or rotated key is 401 "invalid_client". Its other 400s ("invalid_request")
  // mean our request was wrong: a bug of ours, not the student's, so it must never text every student to reconnect.
  if (!response.ok) {
    const body = (await response.text()).slice(0, 200);
    const message = `Canvas token refresh: ${response.status} ${body}`;
    const refused = response.status === 401 || (response.status === 400 && /"error"\s*:\s*"invalid_grant"/.test(body));
    throw refused ? new ConnectionBroken(message) : new Error(message);
  }
  const { access_token, expires_in } = (await response.json()) as { access_token: string; expires_in?: number };
  const newExpiresAt = expires_in ? new Date(now.getTime() + expires_in * 1000).toISOString() : null;
  await store.updateConnectionToken(db, connection.userId, INPUT, await encrypt(connectionsKey, access_token), newExpiresAt);
  return access_token;
}

// One Canvas API list, following its "next" links (Canvas pages lists by the Link header). `stopped` says it hit the
// page guard with more still to read.
async function canvasGet(domain: string, path: string, token: string): Promise<{ items: unknown[]; stopped: boolean }> {
  const results: unknown[] = [];
  let url: string | null = `https://${domain}${path}`;
  for (let page = 0; url; page++) {
    if (page === MAX_PAGES) return { items: results, stopped: true };
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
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
    if (url && new URL(url).hostname !== domain) url = null; // the token only ever goes to the student's own school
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
