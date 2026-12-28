// The admin park's data (2026-11-12), built by the data analysis cycle: each room answers one of Mr. Levine's questions
// (is it working, is it growing and keeping people, is it helping, will schools pay), every number comes with last week,
// a trend and its record, and the data is cleaned first: days are Eastern, testers (the accounts made before move day
// that didn't move) are left out of people counts, numbers that can't get texts are left out of failures, and new people
// are sorted by where they came from. No student's words, names or numbers leave this file (the words some houses
// show come from parkHouses.ts, blanked there).
//
// Two parts: live() every 10 seconds (today so far, what just happened), and full() every 5 minutes (30 days of trends,
// cohorts, schools, the lighthouse, and the question of the week for /reflect).

import { localToUtc, toLocal } from "./core/time";
import { BLOCK_CODES } from "./winback";
import { stateOf } from "./areaCodes";
import { houses, type Houses } from "./parkHouses";
import { KNOWN_SCHOOLS } from "./integrations/canvas/connect";
import { partner as partnerSchool } from "./partner";
import { ACTIVE, OFF, peakActive, signalsSql, type Signal } from "./core/active";
export { ACTIVE };

export const ET = "America/New_York";
export const MOVE = "2026-11-02T14:18:45Z"; // the moved students' rows were made from this second
const SETTLED = "2026-11-02T15:00:00Z"; // a moved student's Canvas connected after this came back
export const DAY = 86_400_000;
// The Greenhouse's New Users (Mr. Levine, 2026-11-19): each person once, the first time they became active (the shared
// rule, src/core/active.ts), filed under the last thing that happened before it: a friend's link (their first text held
// an invite code), the partner-school keyword, a win-back invite, an old-app welcome, or the website's START. With none, legacy if
// they had a legacy account, else discovery. Coming back later changes nothing. Everyone counts, testers and Mr. Levine
// too (2026-11-17).
export const SOURCES = ["friend", "partner", "winback", "app", "website", "other"] as const;
export type Source = (typeof SOURCES)[number];
const STOPPED = "EXISTS (SELECT 1 FROM contacts AS k WHERE k.userId = u.id AND k.stoppedAt IS NOT NULL)";
const FAILED = "(m.status = 'failed' OR m.deliveryError IS NOT NULL)";
// A carrier block (Bandwidth's spam, blocked-sender, volume, blacklist and toll-free verification codes): the codes are
// constant digits, so they're written into the query.
const BLOCKED = `substr(m.deliveryError, 1, 4) IN (${BLOCK_CODES.map((code) => `'${code}'`).join(", ")})`;
// Our partner school's keyword and Canvas address, made safe for a query in src/partner.ts. Without one, nobody matches.
const school = () => partnerSchool() ?? { keyword: "-", domain: "-" };
// A partner-school student: moved from legacy, connected our partner school's Canvas (working or not), texted its keyword first, or picked it on a
// Canvas link (Mr. Levine, 2026-11-19: 90 who chose it but hadn't finished connecting showed as everyone else; links
// are kept 30 days past expiry, so a pick older than that without a connection falls back out).
export function atPartner(u = "u"): string {
  const { keyword, domain } = school();
  return `(${u}.tipsHeld = 1 OR ${u}.source = '${keyword}' OR EXISTS (SELECT 1 FROM connections AS s WHERE s.userId = ${u}.id AND s.input = 'canvas' AND s.domain = '${domain}')
  OR EXISTS (SELECT 1 FROM links AS l WHERE l.userId = ${u}.id AND l.purpose = 'canvas' AND l.domain = '${domain}'))`;
}

// Eastern dates and hours, cached by UTC hour (the offset never changes within one).
const offsets = new Map<string, number>();
function etShift(iso: string): number {
  const key = iso.slice(0, 13);
  let shift = offsets.get(key);
  if (shift === undefined) {
    const at = new Date(`${key}:00:00Z`);
    shift = toLocal(at, ET).getTime() - at.getTime();
    offsets.set(key, shift);
  }
  return shift;
}
export const etDate = (iso: string) => new Date(Date.parse(iso) + etShift(iso)).toISOString().slice(0, 10);
export const etMidnight = (date: string) => localToUtc(`${date}T00:00`, ET).toISOString();
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export type Side = "all" | "partner" | "others"; // the who lever
export const SIDES: Side[] = ["all", "partner", "others"];

export type Job = "lists" | "canvas" | "retries" | "thanks" | "report";

export interface Tally {
  people: number; // got their list
  sent: number; // texts out
  failed: number; // texts out that failed (numbers that can't get texts left out)
  received: number; // texts in
  replies: number;
  waitMs: number | null; // median wait for a reply, from the text reaching Bandwidth to the reply going out
  joined: number; // new people (not moved, not testers)
  back: number; // moved partner-school students who reconnected Canvas
  stops: number;
  leavers: number; // STOPs from people who had been getting their list (a list in the 30 days before), the report's rule
  blocks: number; // texts out refused by a carrier block (numbers that can't get texts included: a block is about the shared number)
}

export interface Live {
  now: string;
  today: Tally; // since Eastern midnight
  lastWeek: Tally; // the same day last week, up to the same time
  reach: number; // people who got their list in the last 24 hours
  jobs: { job: Job; lastAt: string | null; stalled: boolean }[];
}

interface Row {
  id: string;
  createdAt: string;
  sentAt: string | null;
  receivedAt: string | null;
  aiMs: number | null;
  direction: string;
  kind: string;
  status: string | null;
  failed: number;
  actions: string | null;
  replyTo: string | null;
  userId: string;
  stopped: number;
  blocked: number;
  thanked: number;
  leaver: number; // a STOP from someone who got a list in the 30 days before it
  partner: number; // the who lever: a partner-school student (moved, or connected our partner school's Canvas)
}

const ROW_SQL = `SELECT m.id, m.createdAt, m.sentAt, m.receivedAt, m.aiMs, m.direction, m.kind, m.status, ${FAILED} AS failed, m.actions, m.replyTo,
    m.userId, ${STOPPED} AS stopped, ${BLOCKED} AS blocked,
    (m.actions = 'chitChat' AND lower(m.body) LIKE '%thank%') AS thanked,
    (m.actions = 'stop' AND EXISTS (SELECT 1 FROM messages AS d WHERE d.userId = m.userId AND d.kind = 'digest' AND d.direction = 'out'
      AND d.status = 'sent' AND d.createdAt < m.createdAt AND d.createdAt >= strftime('%Y-%m-%dT%H:%M:%fZ', m.createdAt, '-30 days'))) AS leaver,
    ${atPartner()} AS partner
  FROM messages AS m JOIN users AS u ON u.id = m.userId`;

function emptyTally(): Tally {
  return { people: 0, sent: 0, failed: 0, received: 0, replies: 0, waitMs: null, joined: 0, back: 0, stops: 0, leavers: 0, blocks: 0 };
}

// Adds messages to a tally. people is counted from distinct users afterwards.
function tallyRows(rows: Row[], joined: string[], back: string[]): Tally {
  const tally = emptyTally();
  const people = new Set<string>();
  for (const row of rows) {
    if (row.direction === "in") {
      tally.received++;
      if (row.actions === "stop") tally.stops++;
      if (row.leaver) tally.leavers++;
      continue;
    }
    if (row.status === "queued") continue;
    if (row.blocked) tally.blocks++;
    if (row.failed && !row.stopped) tally.failed++;
    if (row.failed) continue;
    tally.sent++;
    if (row.kind === "digest") people.add(row.userId);
    if (row.kind === "reply") tally.replies++;
  }
  tally.people = people.size;
  tally.waitMs = median(replyWaits(rows));
  tally.joined = joined.length;
  tally.back = back.length;
  return tally;
}

// Each reply's wait in ms, from the text reaching Bandwidth to the reply going out (under an hour; the text asked within these rows).
// Waits under a second are left out: reply timing wasn't saved right before 2026-10-27, and those read 0 to 0.8 seconds,
// while the fastest real reply since is 1.1 (checked 2026-11-18).
function replyWaits(rows: Row[]): number[] {
  const received = new Map(rows.filter((row) => row.direction === "in").map((row) => [row.id, row.receivedAt ?? row.createdAt]));
  const waits: number[] = [];
  for (const row of rows) {
    if (row.direction !== "out" || row.kind !== "reply" || row.status === "queued" || row.failed) continue;
    const asked = row.replyTo ? received.get(row.replyTo) : undefined;
    if (asked && row.sentAt) waits.push(Date.parse(row.sentAt) - Date.parse(asked));
  }
  return waits.filter((wait) => wait >= 1000 && wait < 3_600_000);
}

// Each reply's wait in parts, for the Clinic (one focus, Mr. Levine, 2026-11-18): the text in's ID, then the whole wait,
// the hop from Bandwidth to the Worker, and the AI, in seconds to a tenth; "the rest" is the whole less the two. Same
// rows and cleaning as replyWaits.
function replyParts(rows: Row[]): [string, number, number, number][] {
  const texts = new Map(rows.filter((row) => row.direction === "in").map((row) => [row.id, row]));
  const out: [string, number, number, number][] = [];
  const tenth = (ms: number) => Math.round(ms / 100) / 10;
  for (const row of rows) {
    if (row.direction !== "out" || row.kind !== "reply" || row.status === "queued" || row.failed || !row.sentAt || !row.replyTo) continue;
    const text = texts.get(row.replyTo);
    if (!text) continue;
    const asked = Date.parse(text.receivedAt ?? text.createdAt), wait = Date.parse(row.sentAt) - asked;
    if (wait < 1000 || wait >= 3_600_000) continue;
    out.push([text.id, tenth(wait), tenth(Math.max(0, Date.parse(text.createdAt) - asked)), tenth(text.aiMs ?? 0)]);
  }
  return out;
}

// What kind of text each row is, for the Post Office's Texts a day (Mr. Levine, 2026-11-18): a row per kind, with kinds
// under about 1% (notices, Canvas follow-ups, hand-written notes) folded into other. Texts in are their own row; a save on
// the settings page isn't a text, so it's left out.
export const KINDS = ["lists", "replies", "in", "winback", "welcomes", "reminders", "other"] as const;
export type Kind = (typeof KINDS)[number];
function kindOf(row: Row): Kind | null {
  if (row.direction === "in") return row.kind === "text" ? "in" : null;
  if (row.status === "queued" || row.failed) return null;
  const kinds: Record<string, Kind> = { digest: "lists", reply: "replies", invite: "winback", welcome: "welcomes", thanks: "welcomes", reminder: "reminders", habit: "reminders" };
  return kinds[row.kind] ?? "other";
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Who joined (not moved, not imported, not a tester) and which moved students came back, between two moments.
async function arrivals(db: D1Database, from: string) {
  const [joined, back] = await db.batch([
    db.prepare(`SELECT u.createdAt AS at FROM users AS u WHERE u.tipsHeld = 0 AND u.importedAt IS NULL AND u.createdAt >= ?1 AND u.createdAt >= '${MOVE}'`).bind(from),
    db
      .prepare(
        `SELECT c.connectedAt AS at FROM connections AS c JOIN users AS u ON u.id = c.userId
          WHERE u.tipsHeld = 1 AND c.input = 'canvas' AND c.brokenAt IS NULL AND c.connectedAt >= ?1 AND c.connectedAt >= '${SETTLED}'`,
      )
      .bind(from),
  ]);
  return { joined: (joined.results as { at: string }[]).map((row) => row.at), back: (back.results as { at: string }[]).map((row) => row.at) };
}

export async function live(db: D1Database, now: Date): Promise<Live> {
  const nowIso = now.toISOString();
  const today = etDate(nowIso);
  const todayStart = etMidnight(today);
  const lastWeekDay = addDays(today, -7);
  const lastWeekStart = etMidnight(lastWeekDay);
  const lastWeekEnd = etMidnight(addDays(lastWeekDay, 1));
  const weekAgo = new Date(now.getTime() - 7 * DAY).toISOString();
  const [rows, reach, jobs] = await db.batch([
    db.prepare(`${ROW_SQL} WHERE (m.createdAt >= ?1 AND m.createdAt < ?2) OR m.createdAt >= ?3`).bind(lastWeekStart, lastWeekEnd, todayStart),
    db
      .prepare(
        `SELECT COUNT(DISTINCT m.userId) AS n FROM messages AS m JOIN users AS u ON u.id = m.userId
          WHERE m.kind = 'digest' AND m.status = 'sent' AND m.createdAt >= ?`,
      )
      .bind(new Date(now.getTime() - DAY).toISOString()),
    db
      .prepare(
        `SELECT
          (SELECT MAX(sentAt) FROM messages WHERE kind = 'digest' AND createdAt >= ?1) AS lists,
          (SELECT COUNT(*) FROM users WHERE optedOut = 0 AND nextSendAt < ?2) AS listsLate,
          (SELECT MAX(lastPullAt) FROM connections WHERE input = 'canvas' AND brokenAt IS NULL) AS canvas,
          (SELECT COUNT(*) FROM connections WHERE input = 'canvas' AND brokenAt IS NULL) AS pullable,
          (SELECT MAX(sentAt) FROM messages WHERE attempts > 0 AND createdAt >= ?1) AS retries,
          (SELECT COUNT(*) FROM messages WHERE status = 'queued' AND attempts = 0 AND createdAt < ?3) AS retriesStuck,
          (SELECT MAX(createdAt) FROM messages WHERE kind = 'thanks') AS thanks,
          (SELECT COUNT(*) FROM users AS f WHERE f.invitedBy IS NOT NULL AND f.thankedAt IS NULL AND f.createdAt < ?4
            AND (EXISTS (SELECT 1 FROM connections AS c WHERE c.userId = f.id AND c.input = 'canvas' AND c.brokenAt IS NULL)
              OR EXISTS (SELECT 1 FROM messages AS t WHERE t.userId = f.id AND t.direction = 'in' AND t.actions LIKE '%createEvent%'))) AS thanksStuck,
          (SELECT date FROM reportLog WHERE length(date) = 10 ORDER BY date DESC LIMIT 1) AS report,
          (SELECT error FROM reportLog WHERE length(date) = 10 ORDER BY date DESC LIMIT 1) AS reportError`,
      )
      .bind(weekAgo, new Date(now.getTime() - 15 * 60_000).toISOString(), new Date(now.getTime() - 20 * 60_000).toISOString(), new Date(now.getTime() - 36 * 3_600_000).toISOString()),
  ]);
  const all = rows.results as Row[];
  const { joined, back } = await arrivals(db, lastWeekStart);
  const lastWeekCut = new Date(now.getTime() - 7 * DAY).toISOString();
  const inToday = (at: string) => at >= todayStart;
  const inLastWeek = (at: string) => at >= lastWeekStart && at < lastWeekCut;
  const j = (jobs.results[0] ?? {}) as Record<string, string | number | null>;
  return {
    now: nowIso,
    today: tallyRows(all.filter((row) => inToday(row.createdAt)), joined.filter(inToday), back.filter(inToday)),
    lastWeek: tallyRows(all.filter((row) => inLastWeek(row.createdAt)), joined.filter(inLastWeek), back.filter(inLastWeek)),
    reach: ((reach.results[0] ?? {}) as { n?: number }).n ?? 0,
    jobs: [
      { job: "lists", lastAt: (j.lists as string) ?? null, stalled: Number(j.listsLate) > 0 },
      { job: "canvas", lastAt: (j.canvas as string) ?? null, stalled: Number(j.pullable) > 0 && (!j.canvas || (j.canvas as string) < new Date(now.getTime() - 26 * 3_600_000).toISOString()) },
      { job: "retries", lastAt: (j.retries as string) ?? null, stalled: Number(j.retriesStuck) > 0 },
      { job: "thanks", lastAt: (j.thanks as string) ?? null, stalled: Number(j.thanksStuck) > 0 },
      { job: "report", lastAt: j.report ? `${j.report}T11:00:00Z` : null, stalled: reportStalled((j.report as string) ?? null, (j.reportError as string) ?? null, now) },
    ],
  };
}

// The Friday report stalled if last Friday's (from 7 AM Eastern, an hour after it starts) is missing or failed. Its
// first Friday was 2026-11-13.
function reportStalled(date: string | null, error: string | null, now: Date): boolean {
  const friday = reportDue(now);
  if (friday < "2026-11-13") return false;
  return date !== friday || !!error;
}

// The date of the latest Friday report that should be out by `now` (from 7 AM Eastern), "YYYY-MM-DD".
export function reportDue(now: Date): string {
  const local = toLocal(now, ET);
  let back = (local.getUTCDay() - 5 + 7) % 7;
  if (back === 0 && local.getUTCHours() < 7) back = 7;
  return new Date(local.getTime() - back * DAY).toISOString().slice(0, 10);
}

export interface Day extends Omit<Tally, "joined" | "back"> {
  date: string;
  joined: Record<Source, number>; // people who first became active that day, by the last touch before it
  thanks: number; // texts that thank us, and "Loved" reactions
  invites: number; // people who texted "invite"
  deadlines: number; // deadlines met that day
  waits: number[]; // each reply's wait that day, in seconds to a tenth, for the Reply wait dot strip
  lost: number; // Canvas logins that worked here and died that day (the Mushroom Shed)
  back: number; // dead logins that came back that day
  kinds: Record<Kind, number>; // texts that day by kind (sent, not failed; texts in as "in")
  replyParts: [string, number, number, number][]; // each reply that day: the text in's ID, wait, hop and AI in seconds (the Clinic)
}

export interface CampusSchool {
  name: string;
  stage: "lead" | "talking" | "paying";
  students: number; // got a text in the last 7 days: the report's headline, measured now (2026-11-18)
  contract: number | null; // dollars a year
  renewsMonth: number | null;
  renewedAt: string | null;
  budgetOwner: string | null; // the pipeline board's card (2026-11-18): who owns the budget, the last touch, the next step and its date
  lastTouchAt: string | null;
  nextStep: string | null;
  nextStepAt: string | null;
}

export interface Full {
  days: Day[]; // 35 Eastern days, oldest first, today last (35, so Days 30 can show 4 whole Monday weeks before this one)
  touches: number[]; // the War Room (Mr. Levine, 2026-11-21): touches to schools on each of those days, the sales force
  schools: CampusSchool[];
  fireworks: boolean;
  deadlinesMet: number;
  trustYears: number;
  trustPaused: boolean; // a carrier block since the streak was last set: a storm, and a repair
  countries: string[];
  states: Record<string, number>; // people who got a list this week, by US state (DC and Puerto Rico too), from area codes
  places: Record<"all" | "partner" | "others", Record<7 | 30, { states: Record<string, number>; countries: string[] }>>; // the same, by both levers
  outside: number;
  inviters: number;
  friends: number;
  linkVisits: number;
  question: Finding; // the question of the week, read by /reflect
  houses: Omit<Houses, "shedDays">; // the newer houses' data (see parkHouses.ts)
  daysBy: { partner: Day[]; others: Day[] }; // the who lever: the same 30 days for partner-school students, and for everyone else
  costs: Costs;
  visits: { date: string; visits: number }[];
  // The 1st house's one number (one focus, Mr. Levine, 2026-11-18): people active in the 7 days up to each of the last
  // 30 Eastern days (a list sent, or a text in), by the who lever.
  war: Record<Side, { date: string; n: number }[]>;
  // The 8th house (Mr. Levine, 2026-11-20): potential users, reachable (no STOP) and not active right now, in the Mushroom
  // Shed's 5 layers, newest on top, by the who lever (Mr. Levine, 2026-11-22).
  pool: Record<Side, { total: number; layers: { key: PoolLayer; n: number }[] }>;
}

// A finding, with its "but": the Bias step of the cycle, so a number can't mislead (Mr. Levine, 2026-11-12).
export interface Finding {
  text: string;
  but: string;
}

// Moved partner-school students already getting lists on move day were users then, so they're never new: a moved student counts
// only if they had texted us or connected Canvas again here by the time they first became active. The partner-school keyword is read from the text's wording, kept 30
// days, and from the user's saved source for a first text, kept for good.
export function activatedSql(): string {
  const { keyword, domain } = school();
  return `WITH a AS (SELECT m.userId, MIN(m.createdAt) AS at FROM messages AS m WHERE ${ACTIVE} GROUP BY m.userId)
  SELECT a.at, ${atPartner()} AS partnered,
    (SELECT MIN(t.createdAt) FROM messages AS t WHERE t.userId = u.id AND t.direction = 'in') AS firstIn,
    u.invitedBy IS NOT NULL AS invited, u.source = '${keyword}' AS keywordFirst,
    (SELECT MAX(t.createdAt) FROM messages AS t WHERE t.userId = u.id AND t.direction = 'in' AND t.createdAt <= a.at AND t.actions LIKE 'connect:canvas%' AND upper(trim(t.body, ' .!')) = '${keyword.toUpperCase()}') AS keywordAt,
    (SELECT MAX(t.createdAt) FROM messages AS t WHERE t.userId = u.id AND t.direction = 'out' AND t.kind = 'invite' AND t.createdAt <= a.at) AS inviteAt,
    (SELECT MAX(t.createdAt) FROM messages AS t WHERE t.userId = u.id AND t.direction = 'out' AND t.kind = 'welcome' AND t.createdAt <= a.at) AS welcomeAt,
    (SELECT MAX(t.createdAt) FROM messages AS t WHERE t.userId = u.id AND t.direction = 'in' AND t.actions = 'start' AND t.createdAt <= a.at) AS startAt,
    (u.importedAt IS NOT NULL OR u.tipsHeld = 1 OR u.source = 'app') AS legacy,
    ((u.source = '${keyword}' OR EXISTS (SELECT 1 FROM messages AS t WHERE t.userId = u.id AND t.direction = 'in' AND t.actions LIKE 'connect:canvas%' AND upper(trim(t.body, ' .!')) = '${keyword.toUpperCase()}'))
      AND EXISTS (SELECT 1 FROM connections AS c WHERE c.userId = u.id AND c.input = 'canvas' AND c.domain = '${domain}')) AS confirmed
  FROM a JOIN users AS u ON u.id = a.userId
  WHERE NOT (u.tipsHeld = 1 AND NOT EXISTS (SELECT 1 FROM messages AS n WHERE n.userId = u.id AND n.createdAt <= a.at
    AND (n.direction = 'in' OR (n.kind = 'notice' AND n.actions = 'connected'))))`;
}
interface Activated {
  at: string; partnered: number; firstIn: string | null; invited: number; keywordFirst: number;
  keywordAt: string | null; inviteAt: string | null; welcomeAt: string | null; startAt: string | null; legacy: number;
  confirmed: number; // texted our partner school's keyword and connected its Canvas, at any time
}
// The last touch before someone first became active, or where they came from with none.
// A confirmed partner-school student (texted the keyword and connected the school's Canvas) is the announcement's, whenever the keyword came
// (Mr. Levine, 2026-11-19, after one texted a phone number 17 seconds before the keyword and was filed as discovery: no adult
// tester would text the keyword and connect the school's Canvas). The keyword is read from a first text's saved source for good, and
// from a later text's wording for its 30 days.
export function sourceOf(p: Activated): Source {
  if (p.confirmed) return "partner";
  const before = (at: string | null) => (at && at <= p.at ? at : null);
  const touches: [Source, string | null][] = [
    ["friend", p.invited ? before(p.firstIn) : null],
    ["partner", p.keywordAt ?? (p.keywordFirst ? before(p.firstIn) : null)],
    ["winback", p.inviteAt],
    ["app", p.welcomeAt],
    ["website", p.startAt],
  ];
  let best: [Source, string] | null = null;
  for (const [source, at] of touches) if (at && (!best || at > best[1])) best = [source, at];
  return best ? best[0] : p.legacy ? "app" : "other";
}
const OURS = ["Bandwidth", "canvas", "claude", "legacy"];
const RENEWAL_DAYS = 7;

export async function full(db: D1Database, now: Date): Promise<Full> {
  const nowIso = now.toISOString();
  const today = etDate(nowIso);
  const first = addDays(today, -34);
  const start = etMidnight(first);
  const weekAgo = new Date(now.getTime() - 7 * DAY).toISOString();
  const monthAgo = new Date(now.getTime() - 30 * DAY).toISOString();
  const [rows, feedback, tallies, blocks, signalRows, outside, plaza, schools, visits, invoiceRows, texted, segmentsNow, activated, touchRows] = await db.batch([
    db.prepare(`${ROW_SQL} WHERE m.createdAt >= ?`).bind(etMidnight(addDays(today, -35))), // 35 whole days before today
    db.prepare(`SELECT f.createdAt, f.body LIKE 'Loved%' AS loved, ${atPartner()} AS partner FROM feedback AS f JOIN users AS u ON u.id = f.userId WHERE f.createdAt >= ?`).bind(start),
    db.prepare("SELECT name, value, updatedAt FROM tallies"),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM messages WHERE direction = 'out' AND substr(deliveryError, 1, 4) IN (${BLOCK_CODES.map(() => "?").join(", ")})
          AND createdAt > COALESCE((SELECT updatedAt FROM tallies WHERE name = 'trustYears'), '')`,
      )
      .bind(...BLOCK_CODES),
    // Signs of use and ends of active stretches for the last 30 days and today, each tagged "partner:prefix" (at our partner school, and
    // the first 5 characters of their number), for the War Room's and the Map Room's peaks.
    db
      .prepare(signalsSql(`COALESCE(${atPartner()}, 0) || ':' || COALESCE((SELECT substr(k.address, 1, 5) FROM contacts AS k WHERE k.userId = u.id LIMIT 1), '')`))
      .bind(etMidnight(addDays(today, -30))),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM (SELECT input AS name FROM events UNION SELECT input FROM connections UNION SELECT output FROM contacts)
          WHERE name NOT IN (${OURS.map(() => "?").join(", ")})`,
      )
      .bind(...OURS),
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM users WHERE inviteCode IS NOT NULL) AS inviters,
        (SELECT COUNT(*) FROM users AS f WHERE f.invitedBy IS NOT NULL AND EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = f.id AND (${ACTIVE}))) AS friends,
        (SELECT COALESCE(SUM(visits), 0) FROM inviteVisits) AS linkVisits`,
    ),
    db.prepare(
      `SELECT s.name, s.stage, s.domain, s.contract, s.renewsMonth, s.renewedAt,
        (SELECT COUNT(DISTINCT m.userId) FROM messages AS m JOIN connections AS c ON c.userId = m.userId AND c.input = 'canvas' AND c.domain = s.domain
          WHERE m.direction = 'out' AND m.status = 'sent' AND m.kind IN ('digest', 'reply', 'reminder', 'habit') AND m.createdAt >= ?1) AS students,
        s.budgetOwner, s.lastTouchAt, s.nextStep, s.nextStepAt
      FROM schools AS s
      ORDER BY CASE s.stage WHEN 'paying' THEN 0 WHEN 'talking' THEN 1 ELSE 2 END, s.stageAt, s.id`,
    ).bind(weekAgo),
    db.prepare("SELECT date, visits FROM parkVisits ORDER BY date DESC LIMIT 14"),
    db.prepare("SELECT * FROM invoices ORDER BY invoiceDate"),
    db.prepare("SELECT substr(sentAt, 1, 7) AS month, COUNT(DISTINCT userId) AS people FROM messages WHERE kind = 'digest' AND status = 'sent' AND sentAt IS NOT NULL GROUP BY month"),
    db
      .prepare(
        "SELECT COALESCE(SUM(segments), 0) AS segments, COUNT(segments) AS known, COUNT(*) AS texts, (SELECT COALESCE(SUM(segments), 0) FROM messages WHERE direction = 'in' AND createdAt >= ?1) AS received FROM messages WHERE direction = 'out' AND sentAt >= ?1",
      )
      .bind(nowIso.slice(0, 7) + "-01T00:00:00Z"),
    db.prepare(activatedSql()), // everyone who has ever been active, and the touches before their first time
    db.prepare("SELECT at FROM salesTouches WHERE at >= ?").bind(etMidnight(addDays(today, -35))), // the War Room's sales force
  ]);

  // The houses (2026-11-18), and days.
  const house = await houses(db, now);
  const all = rows.results as Row[];
  const firsts = (activated.results as Activated[]).map((person) => ({ at: person.at, partnered: person.partnered, source: sourceOf(person) }));
  const loved = (feedback.results as { createdAt: string; loved: number; partner: number }[]).filter((row) => row.loved);
  const tally = Object.fromEntries((tallies.results as { name: string; value: number; updatedAt: string }[]).map((row) => [row.name, row]));
  // The same 30 days for everyone, or only one side of the who lever (deadlines met are counted for everyone only).
  const buildDays = (side: "all" | "partner" | "others"): Day[] => {
    const keep = (partner: number) => side === "all" || (side === "partner") === !!partner;
    const byDay = new Map<string, Row[]>();
    for (const row of all) {
      if (!keep(row.partner)) continue;
      const date = etDate(row.createdAt);
      if (!byDay.has(date)) byDay.set(date, []);
      byDay.get(date)!.push(row);
    }
    const out: Day[] = [];
    for (let date = first; date <= today; date = addDays(date, 1)) {
      const dayRows = byDay.get(date) ?? [];
      // New Users (Mr. Levine, 2026-11-19): people who first became active that day, by the last touch before it.
      const qualifiedToday = firsts.filter((person) => keep(person.partnered) && etDate(person.at) === date);
      const { joined: _joined, back: _back, ...dayTally } = tallyRows(dayRows, [], []);
      out.push({
        ...dayTally,
        date,
        joined: Object.fromEntries(SOURCES.map((source) => [source, qualifiedToday.filter((person) => person.source === source).length])) as Record<Source, number>,
        thanks: dayRows.filter((row) => row.thanked).length + loved.filter((row) => keep(row.partner) && etDate(row.createdAt) === date).length,
        invites: dayRows.filter((row) => row.actions === "invite").length,
        deadlines: side === "all" ? (tally[`deadlinesMet:${date}`]?.value ?? 0) : 0,
        waits: replyWaits(dayRows).map((wait) => Math.round(wait / 100) / 10),
        lost: house.shedDays[side][date]?.lost ?? 0,
        back: house.shedDays[side][date]?.back ?? 0,
        kinds: Object.fromEntries(KINDS.map((kind) => [kind, dayRows.filter((row) => kindOf(row) === kind).length])) as Record<Kind, number>,
        replyParts: replyParts(dayRows),
      });
    }
    return out;
  };
  const days = buildDays("all");

  // Schools (the Office's plaque reads the paying ones).
  const campus = (schools.results as (CampusSchool & { domain: string | null })[]).map(({ domain: _domain, ...school }) => school);

  // Every count of active users is a peak (src/core/active.ts, Mr. Levine, 2026-11-20).
  const signals = signalRows.results as Signal<string>[];
  const onSide = (side: Side) => (tag: string) => side === "all" || (side === "partner") === tag.startsWith("1:");

  // Places: the peak of people active at once in the last 7 or 30 days, for each first 5 characters of a number, by the
  // who lever. The town itself shows everyone's 7 days.
  const byTag = new Map<string, Signal<string>[]>();
  for (const signal of signals) (byTag.get(signal.tag) ?? byTag.set(signal.tag, []).get(signal.tag)!).push(signal);
  const prefixRows = [...byTag].map(([tag, list]) => {
    const [week, month] = peakActive(list, [[weekAgo, nowIso], [monthAgo, nowIso]]);
    return { prefix: tag.slice(2), partner: Number(tag.startsWith("1:")), week, month };
  });
  const places = {} as Full["places"];
  for (const side of ["all", "partner", "others"] as const) {
    places[side] = { 7: { states: {}, countries: [] }, 30: { states: {}, countries: [] } };
    for (const [days, key] of [[7, "week"], [30, "month"]] as const) {
      const countries = new Set<string>();
      const states = places[side][days].states;
      for (const row of prefixRows) {
        const n = row[key];
        if (!n || (side !== "all" && (side === "partner") !== !!row.partner)) continue;
        const country = countryOf(row.prefix);
        countries.add(country);
        const state = country === "US" ? stateOf(row.prefix.slice(2, 5)) : null;
        if (state) states[state] = (states[state] ?? 0) + n;
      }
      places[side][days].countries = [...countries];
    }
  }
  const { states, countries } = places.all[7];

  // The Lighthouse (10th house; the 1st's until 2026-11-21): each of the last 30 Eastern days' peak of people active at once (src/core/active.ts), today's so far.
  const war = {} as Full["war"];
  const warDates: string[] = [];
  for (let date = addDays(today, -29); date <= today; date = addDays(date, 1)) warDates.push(date);
  const dayWindows = warDates.map((date): [string, string] => [etMidnight(date), [etMidnight(addDays(date, 1)), nowIso].sort()[0]]);
  for (const side of SIDES) {
    const peaks = peakActive(signals, dayWindows, onSide(side));
    war[side] = warDates.map((date, i) => ({ date, n: peaks[i] }));
  }
  // The 8th house, the Mushroom Shed (Mr. Levine, 2026-11-20): potential users, reachable (no STOP) and not active right
  // now (src/core/active.ts), as a mound of layers, by the milestone that says what would bring them back: started
  // (texted us, never got set up), quiet (active here, then not), breach (moved partner-school students whose legacy use ended when
  // Instructure rotated the key, May 1, 2026, or later) and unreachable (a phone that refuses our texts), then everyone
  // else by whole years since they went quiet in legacy ('y0' under a year, 'y1' 1 to 2 years...: Mr. Levine, 2026-11-22,
  // in place of "still students" and "graduated"; legacy's last change to their account, or their sign-up). By the who
  // lever (Mr. Levine, 2026-11-22: our partner school's pool is its second touch, everyone else's waits on the calendar feed).
  const [poolRows] = await db.batch([
    db.prepare(`SELECT CASE WHEN stopped THEN 'unreachable' WHEN last IS NOT NULL THEN 'quiet' WHEN texted THEN 'started'
          WHEN moved AND (inactiveSince IS NULL OR inactiveSince >= '${KEY_ROTATED}') THEN 'breach'
          ELSE 'y' || CAST((julianday(?1) - julianday(COALESCE(inactiveSince, signedUpAt, made))) / 365.25 AS INTEGER) END AS layer,
          partner, count(*) AS n
      FROM (SELECT q.*, NULLIF(min(
            COALESCE((SELECT MIN(m.createdAt) FROM messages AS m WHERE m.userId = q.id AND ${OFF} AND m.createdAt > q.last), '9999'),
            COALESCE((SELECT MIN(k.stoppedAt) FROM contacts AS k WHERE k.userId = q.id AND k.stoppedAt > q.last), '9999')), '9999') AS offAt
        FROM (SELECT u.id, u.createdAt AS made, u.inactiveSince, u.signedUpAt, u.tipsHeld = 1 AS moved,
            EXISTS (SELECT 1 FROM messages AS t WHERE t.userId = u.id AND t.direction = 'in') AS texted,
            EXISTS (SELECT 1 FROM contacts AS k WHERE k.userId = u.id AND k.stoppedAt IS NOT NULL) AS stopped,
            (SELECT MAX(m.createdAt) FROM messages AS m WHERE m.userId = u.id AND (${ACTIVE})) AS last,
            COALESCE(${atPartner()}, 0) AS partner
          FROM users AS u
          WHERE u.optedOut = 0) AS q)
      WHERE last IS NULL OR offAt IS NOT NULL
      GROUP BY 1, 2`).bind(now.toISOString()),
  ]);
  const poolCounts = poolRows.results as { layer: PoolLayer; partner: number; n: number }[];
  // Top to bottom (Mr. Levine, 2026-11-22): the campaign layers smallest first, then the years, fewest years first, an
  // empty layer left out.
  const poolOn = (side: Side) => {
    const counts = new Map<PoolLayer, number>();
    for (const row of poolCounts) if (side === "all" || (side === "partner") === (row.partner === 1)) counts.set(row.layer, (counts.get(row.layer) ?? 0) + row.n);
    const layers = [...counts].map(([key, n]) => ({ key, n })).filter((layer) => layer.n > 0);
    const years = (key: string) => (key.startsWith("y") ? Number(key.slice(1)) : -1);
    layers.sort((a, b) => years(a.key) - years(b.key) || a.n - b.n);
    return { total: layers.reduce((a, b) => a + b.n, 0), layers };
  };
  const pool = { all: poolOn("all"), partner: poolOn("partner"), others: poolOn("others") };
  const p = (plaza.results[0] ?? {}) as { inviters?: number; friends?: number; linkVisits?: number };
  const result: Full = {
    days,
    touches: days.map((day) => (touchRows.results as { at: string }[]).filter((row) => etDate(row.at) === day.date).length),
    schools: campus,
    fireworks: campus.some((school) => school.stage === "paying" && !!school.renewedAt && school.renewedAt >= new Date(now.getTime() - RENEWAL_DAYS * DAY).toISOString()),
    deadlinesMet: tally.deadlinesMet?.value ?? 0,
    trustYears: tally.trustYears?.value ?? 0,
    trustPaused: (((blocks.results[0] ?? {}) as { n?: number }).n ?? 0) > 0,
    countries,
    states,
    places,
    outside: ((outside.results[0] ?? {}) as { n?: number }).n ?? 0,
    inviters: p.inviters ?? 0,
    friends: p.friends ?? 0,
    linkVisits: p.linkVisits ?? 0,
    question: { text: "", but: "" },
    daysBy: { partner: buildDays("partner"), others: buildDays("others") },
    houses: (({ shedDays: _shedDays, ...rest }) => rest)(house),
    costs: costs(invoiceRows.results as Invoice[], texted.results as { month: string; people: number }[], (segmentsNow.results[0] ?? {}) as { segments: number; known: number; texts: number; received: number }, now),
    visits: (visits.results as { date: string; visits: number }[]).reverse(),
    war,
    pool,
  };
  result.question = await weeklyQuestion(db, result, today);
  return result;
}

const MOVE_DAY = "2026-11-02";
// Instructure rotated MyTextMate's inherited Canvas key on May 1, 2026, during the Canvas breach, so every saved login
// died that day (786 moved partner-school students went inactive in legacy on it); the new key went in on June 24, 2026.
const KEY_ROTATED = "2026-05-01";
// The Mushroom Shed's layers (Mr. Levine, 2026-11-20 and 2026-11-22): a win-back campaign each, "unreachable" a number
// whose texts were refused 3 times in a row (a phone that blocks us), and "y<n>" n whole years quiet in legacy.
export type PoolLayer = "started" | "quiet" | "breach" | "unreachable" | `y${number}`;

// The question of the week (step 1 of the next cycle, Curiosity): the biggest change on last week, asked as a question,
// or, with no clear change, one of a few lasting questions. Saved once a week so /reflect reads the same one.
export async function weeklyQuestion(db: D1Database, data: Full, today: string): Promise<Finding> {
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const week = addDays(today, -weekday);
  const saved = await db.prepare("SELECT question, but FROM parkQuestions WHERE week = ?").bind(week).first<{ question: string; but: string | null }>();
  if (saved) return { text: saved.question, but: saved.but ?? "" };
  const days = data.days, n = days.length;
  const cleanBefore = !days.slice(n - 14, n - 7).some((day) => day.date <= MOVE_DAY);
  const candidates: [string, (day: Day) => number, string][] = [
    ["Lists a day", (day) => day.people, "Counts people who got their list."],
    ["Texts in a day", (day) => day.received, "Every text people sent us, STOPs included."],
    ["New people a day", (day) => SOURCES.reduce((n, source) => n + day.joined[source], 0), "Everyone whose first text came that day."],
    ["Stops a day", (day) => day.stops, "STOPs from anyone, invites' replies included."],
    ["Thank-yous a day", (day) => day.thanks, "Texts with 'thank', and 'Loved' reactions."],
  ];
  let best: Finding | null = null, size = 0.15;
  if (cleanBefore)
    for (const [name, value, but] of candidates) {
      const a = days.slice(n - 14, n - 7).reduce((t, d) => t + value(d), 0), b = days.slice(n - 7).reduce((t, d) => t + value(d), 0);
      if (a < 10) continue;
      const change = Math.abs(b / a - 1);
      if (change > size) { size = change; best = { text: `${name} went from ${(a / 7).toFixed(1)} to ${(b / 7).toFixed(1)} this week. What changed?`, but }; }
    }
  const LASTING: Finding[] = [
    { text: "Which students text back after their list, and what do they ask for?", but: "Most students never text back, so a few voices can look like everyone." },
    { text: `What would bring a quiet ${partnerSchool()?.name ?? "partner-school"} student back to Canvas?`, but: "Quiet students can't be asked directly without a text they didn't ask for." },
    { text: "Who would miss MyTextMate most if it stopped tomorrow?", but: "Thank-yous show who says so, not who'd feel it." },
  ];
  const question = best ?? LASTING[Math.floor(Date.parse(week) / (7 * DAY)) % LASTING.length];
  await db.prepare("INSERT OR IGNORE INTO parkQuestions (week, question, but) VALUES (?, ?, ?)").bind(week, question.text, question.but).run();
  return question;
}

// What happened since the last look, every 3 seconds: each text out at its send time and each text in, with an opaque
// mark for the person (a hash that changes daily), so one walker is one person. Failures fly no bird (Mr. Levine,
// 2026-11-13: every bird coming home is a text received); the Post Office's bin counts them.
// A text in is saved the moment it arrives (it was saved only once the AI had read it, 6.9 s on average, so texts in
// flew no bird live, only in the replay: 2026-11-13). A save still lands a moment after its time, so a live look also
// reaches back 3 minutes, and the page skips any `id` it already flew.
export interface News {
  now: string;
  events: { id: string; at: string; type: "out" | "in"; who: string }[];
  active?: string[]; // with the page and the replay: the marks of the walkers who are active users (activeWalkers)
  fresh?: string[]; // and the ones whose first sign of use came in the last 6 hours (newWalkers): they sparkle
}
export async function news(db: D1Database, now: Date, since: string | null, hours = 0): Promise<News> {
  const nowIso = now.toISOString();
  const fresh = !hours && !!since && since > new Date(now.getTime() - 60_000).toISOString();
  const from = hours ? new Date(now.getTime() - hours * 3_600_000).toISOString() : fresh ? since! : new Date(now.getTime() - 5_000).toISOString();
  // Saved late, see above; not after a hidden tab or a first look, which would fly minutes of birds at once.
  const after = fresh ? new Date(Date.parse(from) - 3 * 60_000).toISOString() : from;
  const lookback = new Date(Date.parse(after) - 4 * 3_600_000).toISOString(); // retries go out up to 3 hours late
  // A bird home is a text received, nothing else (Mr. Levine, 2026-11-13): a save on the settings page is an "in" row
  // too, but not a text, so it flies no bird (2026-11-23), as the Post Office leaves it out.
  const { results } = await db
    .prepare(
      `SELECT id, direction, createdAt, sentAt, userId FROM messages
        WHERE createdAt >= ?1 AND (
          (direction = 'out' AND sentAt > ?2 AND sentAt <= ?3)
          OR (direction = 'in' AND kind = 'text' AND createdAt > ?2 AND createdAt <= ?3))
        ORDER BY createdAt LIMIT 3000`,
    )
    .bind(lookback, after, nowIso)
    .all<{ id: string; direction: string; createdAt: string; sentAt: string | null; userId: string }>();
  const salt = etDate(nowIso);
  const marks = new Map<string, string>();
  const mark = async (userId: string) => {
    if (!marks.has(userId)) marks.set(userId, await markOf(salt, userId));
    return marks.get(userId)!;
  };
  const events: News["events"] = [];
  for (const row of results) {
    const who = await mark(row.userId);
    if (row.direction === "in") events.push({ id: row.id, at: row.createdAt, type: "in", who });
    else if (row.sentAt && row.sentAt > after && row.sentAt <= nowIso) events.push({ id: row.id, at: row.sentAt, type: "out", who });
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return { now: nowIso, events, active: hours ? await activeWalkers(db, now, hours) : undefined, fresh: hours ? await newWalkers(db, now) : undefined };
}

// A person's mark for the day: an opaque hash that changes daily, so the park never shows who they are.
async function markOf(salt: string, userId: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${userId}`)));
  return [...digest.slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Walkers are only active users (Mr. Levine, 2026-11-20): the marks of people who texted in within the last 6 hours (24 for
// the replay) and
// are active right now (src/core/active.ts), read with the page, the replay and every 30 seconds after, so someone whose
// first text sets them up walks in within 30 seconds, and someone whose stretch ends walks out.
export async function activeWalkers(db: D1Database, now: Date, hours = 6): Promise<string[]> {
  const latest = (rule: string) => `COALESCE((SELECT m.createdAt FROM messages AS m WHERE m.userId = p.id AND ${rule} ORDER BY m.createdAt DESC LIMIT 1), '')`;
  const { results } = await db
    .prepare(
      `SELECT id FROM (SELECT DISTINCT t.userId AS id FROM messages AS t WHERE t.createdAt >= ? AND t.direction = 'in' AND t.kind = 'text') AS p
        WHERE ${latest(ACTIVE)} > max(${latest(OFF)}, COALESCE((SELECT MAX(k.stoppedAt) FROM contacts AS k WHERE k.userId = p.id), ''))`,
    )
    .bind(new Date(now.getTime() - hours * 3_600_000).toISOString())
    .all<{ id: string }>();
  const salt = etDate(now.toISOString());
  return Promise.all(results.map((row) => markOf(salt, row.id)));
}

// Walkers who are new active users (Mr. Levine, 2026-11-21): their first sign of use (src/core/active.ts) came in the last
// 6 hours, by the Greenhouse's rule (a moved student who never came back here isn't new), so they sparkle for the whole
// first stretch they walk the park.
export async function newWalkers(db: D1Database, now: Date, hours = 6): Promise<string[]> {
  const { results } = await db
    .prepare(
      // Only people with a sign of use in the window (by createdAt's index), then none before it (by userId's).
      `WITH a AS (SELECT m.userId, MIN(m.createdAt) AS at FROM messages AS m WHERE m.createdAt >= ?1 AND ${ACTIVE} GROUP BY m.userId)
      SELECT u.id FROM a JOIN users AS u ON u.id = a.userId
      WHERE NOT EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = a.userId AND m.createdAt < ?1 AND ${ACTIVE})
      AND NOT (u.tipsHeld = 1 AND NOT EXISTS (SELECT 1 FROM messages AS n WHERE n.userId = u.id AND n.createdAt <= a.at
        AND (n.direction = 'in' OR (n.kind = 'notice' AND n.actions = 'connected'))))`,
    )
    .bind(new Date(now.getTime() - hours * 3_600_000).toISOString())
    .all<{ id: string }>();
  const salt = etDate(now.toISOString());
  return Promise.all(results.map((row) => markOf(salt, row.id)));
}

// Counts a room opened, by Eastern day (counts only, for /reflect: which questions he looks at).
// "war" was missing from 2026-11-18 to 11-20, so the War Room's visits weren't counted then.
export const ROOMS = ["war", "greenhouse", "post", "maproom", "bandstand", "clinic", "office", "shed", "harbor", "lighthouse", "plaza", "bedroom", "thread", "walk", "replay"];
export async function countRoom(db: D1Database, now: Date, room: string) {
  if (!ROOMS.includes(room)) return;
  await db
    .prepare("INSERT INTO parkRooms (date, room, visits) VALUES (?, ?, 1) ON CONFLICT (date, room) DO UPDATE SET visits = visits + 1")
    .bind(etDate(now.toISOString()), room)
    .run();
}

export function shortName(name: string): string {
  const words = name.split(/\s+/).filter((word) => !/^(of|the|and|at)$/i.test(word));
  return words.length > 2 ? words.map((word) => word[0]).join("").toUpperCase() : name;
}

// A phone number's country, from its first 5 characters ("+1239", "+4479"). +1 is the US unless the area code is
// Canada's; other calling codes by the longest match.
const CANADA = new Set(
  "204 226 236 249 250 263 289 306 343 354 365 367 368 382 403 416 418 428 431 437 438 450 468 474 506 514 519 548 579 581 584 587 604 613 639 647 672 683 705 709 742 753 778 780 782 807 819 825 867 873 879 902 905".split(" "),
);
const CALLING: Record<string, string> = {
  "44": "GB", "52": "MX", "91": "IN", "61": "AU", "49": "DE", "33": "FR", "34": "ES", "39": "IT", "55": "BR", "81": "JP",
  "82": "KR", "86": "CN", "63": "PH", "234": "NG", "353": "IE", "64": "NZ", "31": "NL", "27": "ZA", "57": "CO", "54": "AR",
};
export function countryOf(prefix: string): string {
  const digits = prefix.replace(/^\+/, "");
  if (digits.startsWith("1")) return CANADA.has(digits.slice(1, 4)) ? "CA" : "US";
  for (const length of [3, 2]) if (CALLING[digits.slice(0, length)]) return CALLING[digits.slice(0, length)];
  return `+${digits.slice(0, 2)}`;
}

// Counts one opening of the park page, by Eastern day (counts only, for /reflect's bet).
export async function countVisit(db: D1Database, now: Date) {
  await db
    .prepare("INSERT INTO parkVisits (date, visits) VALUES (?, 1) ON CONFLICT (date) DO UPDATE SET visits = visits + 1")
    .bind(etDate(now.toISOString()))
    .run();
}

// ---------- Costs (2026-11-12): what texting costs, per person texted ----------
// Bandwidth's invoices (saved by src/integrations/bandwidth/billing.ts) are the real cost, each billed on the 7th for
// the month before. This month is an estimate from its texts' segment counts, priced at the latest invoice's rates:
// Bandwidth's own charges never below its monthly minimum, plus carriers' fees, plus tax, projected to the month's end.
// Cloudflare's Workers plan is a flat $5. Per person counts everyone who got their list that month (win-back invites
// went once to about 2,500 quiet students in November, which would make texting look nearly free per person); before
// November 2026 legacy also texted our partner school through the same Bandwidth account, so those months have no per-person figure.
const CLOUDFLARE = 5;
const COMPLETE_FROM = "2026-11";
interface Invoice {
  file: string; invoiceDate: string; total: number; own: number; minimum: number; carrier: number; taxes: number;
  segments: number; outbound: number; carrierSms: number; carrierSegments: number;
  inboundSegments: number | null; inbound: number | null;
}
export interface Costs {
  months: { month: string; total: number; segments: number; people: number | null; perPerson: number | null; usage: number; topUp: number }[]; // invoiced, oldest first; usage counts toward the minimum, topUp is what Bandwidth added to reach it
  thisMonth: { month: string; segments: number; people: number; projected: number | null; perPerson: number | null; through: number }; // through: share of the month gone
  cloudflare: number;
  // Bandwidth's monthly minimum (Mr. Levine, 2026-11-12): under it, Bandwidth tops its own charges up to it. Each invoiced month's own charges (what counts
  // toward it: everything but carriers' fees and taxes), and this month's so far and on pace, from sent and received
  // segments at the latest invoice's rates.
  minimum: { floor: number; months: { month: string; counted: number }[]; soFar: number; onPace: number | null; segmentsNeeded: number | null };
}
function costs(invoices: Invoice[], texted: { month: string; people: number }[], now_: { segments: number; known: number; texts: number; received: number }, now: Date): Costs {
  const floor = partnerSchool()?.minimum ?? 0;
  const peopleIn = new Map(texted.map((row) => [row.month, row.people]));
  const months = invoices.map((invoice) => {
    const [y, m] = invoice.invoiceDate.split("-").map(Number);
    const month = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); // the texting month it bills
    const people = month >= COMPLETE_FROM ? (peopleIn.get(month) ?? null) : null;
    const total = Math.round((invoice.total + CLOUDFLARE) * 100) / 100;
    const usage = Math.round((invoice.minimum > 0 && floor ? floor - invoice.minimum : invoice.own) * 100) / 100;
    return { month, total, segments: invoice.segments, people, perPerson: people ? Math.round((total / people) * 100) / 100 : null, usage, topUp: invoice.minimum };
  });
  const month = now.toISOString().slice(0, 7);
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const through = (now.getTime() - start) / (end - start);
  // Texts whose report hasn't come yet count at the average of those that have.
  const segments = now_.known ? Math.round(now_.segments + (now_.texts - now_.known) * (now_.segments / now_.known)) : 0;
  const people = peopleIn.get(month) ?? 0;
  const rates = invoices[invoices.length - 1];
  let projected: number | null = null;
  if (rates && rates.segments && rates.carrierSegments && through > 0.02 && segments) {
    const projectedSegments = segments / through;
    const least = rates.own + rates.minimum, fixed = rates.own - rates.outbound;
    const own = Math.max(least, fixed + projectedSegments * (rates.outbound / rates.segments));
    const carrier = projectedSegments * (rates.carrierSms / rates.carrierSegments) + (rates.carrier - rates.carrierSms);
    projected = Math.round(((own + carrier) * (1 + rates.taxes / (rates.total - rates.taxes)) + CLOUDFLARE) * 100) / 100;
  }
  return {
    months,
    thisMonth: { month, segments, people, projected, perPerson: projected && people ? Math.round((projected / people) * 100) / 100 : null, through: Math.round(through * 100) / 100 },
    cloudflare: CLOUDFLARE,
    minimum: towardMinimum(floor, months, rates, segments, now_.received ?? 0, through),
  };
}

function towardMinimum(floor: number, months: Costs["months"], rates: Invoice | undefined, sent: number, received: number, through: number): Costs["minimum"] {
  const sentRate = rates && rates.segments ? rates.outbound / rates.segments : null;
  const receivedRate = rates && rates.inboundSegments ? (rates.inbound ?? 0) / rates.inboundSegments : sentRate;
  const soFar = sentRate !== null ? Math.round((sent * sentRate + received * (receivedRate ?? sentRate)) * 100) / 100 : 0;
  return {
    floor,
    months: months.map((month) => ({ month: month.month, counted: month.usage })),
    soFar,
    onPace: sentRate !== null && through > 0.02 ? Math.round((soFar / through) * 100) / 100 : null,
    segmentsNeeded: sentRate && floor ? Math.round(floor / sentRate) : null,
  };
}
