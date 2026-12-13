// The move's practice run (roadmap step 11): for every moved student who gets a list on move day, the list legacy would
// send and the one MyTextMate would send, side by side, so any difference is found before move day.
//   npm run move -- <school>.instructure.com <folder> --dry-run      first, for <folder>/copy.db
//   npm run practice -- <school>.instructure.com <folder>
// Legacy's list is rebuilt from its own rules (getMessage in legacy's controllers/message, read 2026-11-01) on the
// student's Canvas planner; ours comes from a real pull and digest on the copy. Canvas is only read, and only the copy is
// written. It prints counts and kinds of differences only, never a title or a name (decided 2026-10-28).

import { homedir } from "node:os";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { type LegacyUser, readEnv, readLegacy } from "./legacy.ts";
import { decrypt } from "../src/core/crypto.ts";
import { buildDigest } from "../src/core/digest.ts";
import { findConnection, findUser } from "../src/core/store.ts";
import { USER_AGENT } from "../src/integrations/canvas/connect.ts";
import { canvasPull } from "../src/integrations/canvas/pull.ts";
import { fakeD1 } from "../tests/digest/fakeD1.ts";

const [domain, folderArg] = process.argv.slice(2);
if (!domain || !folderArg) throw new Error("usage: npm run practice -- <canvas domain> <folder of a move dry run>");
const path = `${resolve(folderArg)}/copy.db`;
if (!existsSync(path)) throw new Error(`no ${path}: run the move's dry run first`);
const secrets = { ...readEnv(`${homedir()}/secrets/canvas-legacy.env`), ...readEnv(".dev.vars") };
const copy = new DatabaseSync(path);
const { db } = fakeD1(copy);
const now = new Date();
const DAY = 86_400_000;

// A planner item, with the fields legacy's rules read.
interface PlannerItem {
  plannable_id: number | string;
  plannable_type: string;
  plannable_date?: string;
  course_id?: number;
  group_id?: number;
  submissions?: { submitted?: boolean; graded?: boolean; excused?: boolean } | false;
  planner_override?: { marked_complete?: boolean } | null;
}

const legacy = new Map((await readLegacy(`https://${domain}`)).map((user) => [user.phone, user]));
// Everyone who gets a list on move day: texted daily, not quiet, with a working Canvas login.
const students = copy
  .prepare(
    `SELECT users.id, contacts.address FROM users JOIN contacts ON contacts.userId = users.id
    JOIN connections ON connections.userId = users.id AND connections.input = 'canvas' AND connections.brokenAt IS NULL
    WHERE users.optedOut = 0 AND users.quietKey IS NULL AND connections.domain = ?`,
  )
  .all(domain) as { id: string; address: string }[];

const counts: Record<string, number> = {};
const tally = (key: string, n = 1) => (counts[key] = (counts[key] ?? 0) + n);
const queue = [...students];
await Promise.all(
  Array.from({ length: 5 }, async () => {
    for (let student = queue.shift(); student; student = queue.shift()) {
      await compare(student.id, legacy.get(student.address)!).catch((error) => tally(`couldn't compare: ${error instanceof Error ? error.message.slice(0, 60) : error}`));
    }
  }),
);
console.log(`Practice run: ${students.length} students who get a list on move day`);
for (const [key, n] of Object.entries(counts).sort()) console.log(`  ${key}: ${n}`);

async function compare(userId: string, old: LegacyUser) {
  // Ours: a real pull into the copy, then the daily list, as move day's first digest would build it.
  await canvasPull({ clientSecret: secrets.CANVAS_CLIENT_SECRET, connectionsKey: secrets.CONNECTIONS_KEY }, {})(db, userId, now);
  const user = (await findUser(db, userId))!;
  const digest = await buildDigest(db, user, now, { withTip: true });
  const external = new Map((copy.prepare(`SELECT id, externalId FROM events WHERE userId = ?`).all(userId) as { id: string; externalId: string | null }[]).map((row) => [row.id, row.externalId]));
  const ours = digest.listIds.map((id) => external.get(id) ?? "texted");

  // Legacy's: one page of 50 planner items in the next month, filtered and cut as its getMessage does.
  const connection = (await findConnection(db, userId, "canvas"))!;
  const token = await decrypt(secrets.CONNECTIONS_KEY, connection.accessToken);
  const range = new URLSearchParams({ per_page: "50", start_date: now.toISOString(), end_date: new Date(now.getTime() + 30 * DAY).toISOString(), order: "asc" });
  const response = await fetch(`https://${domain}/api/v1/planner/items?${range}`, { headers: { authorization: `Bearer ${token}`, "User-Agent": USER_AGENT } });
  if (!response.ok) throw new Error(`planner ${response.status}`);
  const planner = (await response.json()) as PlannerItem[];
  const id = (item: PlannerItem) => `${item.plannable_type}:${item.plannable_id}`;
  const shown = planner
    .filter((item) => {
      const submissions = item.submissions || {};
      return !(
        submissions.submitted ||
        submissions.graded ||
        (item.planner_override?.marked_complete && old.skipCompleted) ||
        old.skipTypes?.includes(item.plannable_type) ||
        old.skipClasses?.includes(item.course_id!) ||
        old.skipGroups?.includes(item.group_id!) ||
        old.skipEvents?.includes(Number(item.plannable_id))
      );
    })
    .filter((item) => item.plannable_date && Date.parse(item.plannable_date) > now.getTime())
    .sort((a, b) => Date.parse(a.plannable_date!) - Date.parse(b.plannable_date!));
  const inWindow = shown.filter((item) => Date.parse(item.plannable_date!) < now.getTime() + (old.maxDays ?? 5) * DAY);
  const theirs = inWindow.slice(0, old.maxAssignments ?? 6).map(id);

  // What differs, and why, by what Canvas says about each item.
  const byId = new Map(planner.map((item) => [id(item), item]));
  const extra = ours.filter((each) => each !== "texted" && !theirs.includes(each));
  const missing = theirs.filter((each) => !ours.includes(each));
  if (!extra.length && !missing.length) tally(JSON.stringify(ours.filter((each) => each !== "texted")) === JSON.stringify(theirs) ? "same items, same order" : "same items, different order");
  for (const each of extra) {
    const item = byId.get(each);
    const submissions = (item?.submissions || {}) as { graded?: boolean };
    tally(`ours only: ${!item ? "not on legacy's one page of 50 in a month" : submissions.graded ? "graded, not submitted (legacy hides graded)" : item.planner_override?.marked_complete ? "ticked in Canvas" : "other"}`);
  }
  for (const each of missing) {
    const item = byId.get(each)!;
    const submissions = (item.submissions || {}) as { excused?: boolean };
    const saved = copy.prepare("SELECT dateTime, done, hidden, allDay FROM events WHERE userId = ? AND externalId = ?").get(userId, each) as
      | { dateTime: string; done: number; hidden: number; allDay: number }
      | undefined;
    const why =
      item.plannable_type === "announcement" ? "announcement (ours skips them)"
      : submissions.excused ? "excused (ours counts it done)"
      : !saved ? "not pulled by ours"
      : saved.done ? "done in ours"
      : saved.hidden ? "hidden in ours"
      : Date.parse(saved.dateTime) >= now.getTime() + user.lookAheadDays * DAY ? `past our days${saved.allDay ? " (all day, kept to 23:59)" : ""}`
      : extra.length ? "cut by max items, after items only ours lists"
      : "cut by max items";
    tally(`legacy only: ${why}`);
  }
  tally(extra.length || missing.length ? `students whose list differs${extra.some((each) => ((byId.get(each)?.submissions || {}) as { graded?: boolean }).graded) ? " (with a graded item)" : ""}` : "students whose list matches");
  if (!theirs.length && shown.length) tally("legacy: nothing in its days, names the next one");
  if (!ours.length) tally(`ours: no items (${digest.quiet ? "quiet list" : "list"})`);

  // The first line: legacy's "Hi Sam, here is everything you have coming up in the next 5 days:".
  const greeting = old.greeting ?? "Hi";
  const opener = digest.body.split("\n")[0];
  if (!opener.startsWith(`${greeting}${old.name?.trim() ? ` ${old.name.trim()}` : ""}`)) tally(old.greeting ? "opener differs: saved greeting" : "opener differs: no saved greeting (legacy says Hi)");
  if (digest.tip) tally(`ours adds a tip: ${digest.tip}`);
}
