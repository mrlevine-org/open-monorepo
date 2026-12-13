// Moves one school's students from legacy MyTextMate (the Lazy Texts Firestore) into MyTextMate (CLAUDE.md, Migration).
//   npm run move -- <school>.instructure.com <folder> --dry-run
// Reads legacy (read only) and writes the move to <folder>/move.sql: each student's user row, contact, hidden lists,
// texted events and Canvas login, with settings mapped as CLAUDE.md says. Each saved Canvas login is tested first, the
// way the Worker's pull refreshes it (refresh only, no student data read): a working one moves encrypted, a dead one
// moves marked broken and quiet, with no text, so no one is texted on move day who legacy doesn't text (decided
// 2026-10-30). With --dry-run it then copies production into
// <folder>/copy.db, applies the move there, and reads every moved student back through MyTextMate's own code. Production
// is never written. <folder> holds students' phone numbers, so it must be outside the repo.
//   npm run move -- all <folder> --dry-run --key-off nsu.instructure.com
// Every legacy account not yet on MyTextMate, at every school or none, imported quietly (re-engagement slice 1, Mr.
// Levine, 2026-11-14): nobody is texted and nobody gets a list until a later slice says so. Only STOP keeps someone
// opted out (an unpaid legacy subscription doesn't: MyTextMate is free for everyone for now). Each row is marked
// `importedAt`, so the park doesn't count them as new and their first text gets the welcome. Every Canvas login moves
// marked broken, so nothing is pulled: the working ones are listed in <folder>/held.txt (user IDs only) for slice 3
// to start. A login with no refresh token (a token pasted into the legacy app) is tested by its status alone. Legal
// names and emails stay behind: they're kept only for a paying school's report.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { type LegacyUser, readEnv, readLegacy, schoolReport } from "./legacy.ts";
import { encrypt } from "../src/core/crypto.ts";
import { DEFAULT_LOOK_AHEAD_DAYS, DEFAULT_MAX_ITEMS, DEFAULT_SEND_TIME, DEFAULT_SKIP_DAYS, DEFAULT_TIME_ZONE } from "../src/core/defaults.ts";
import { buildDigest } from "../src/core/digest.ts";
import { nextSendAt } from "../src/core/schedule.ts";
import { findConnection, findUser, listContacts, listUnscheduledUsers, type Muted } from "../src/core/store.ts";
import { CANVAS_CLIENT_ID, RETURN, USER_AGENT } from "../src/integrations/canvas/connect.ts";
import { fakeD1 } from "../tests/digest/fakeD1.ts";

const [domain, folderArg, ...flags] = process.argv.slice(2);
if (!domain || !folderArg) throw new Error("usage: npm run move -- <canvas domain> <folder outside the repo> [--dry-run]");
const folder = resolve(folderArg);
if (!relative(process.cwd(), folder).startsWith("..")) throw new Error("the folder holds phone numbers: pick one outside the repo");
mkdirSync(folder, { recursive: true });
const dryRun = flags.includes("--dry-run");
const importAll = domain === "all";
// --key-off nsu.instructure.com,other.edu: schools whose Canvas logins are dead without being tried.
const keyOff = new Set((flags[flags.indexOf("--key-off") + 1] ?? "").split(",").filter((school) => flags.includes("--key-off") && school));
const now = new Date();

// What a refresh-only test says about one saved Canvas login.
type Login = { works: true; accessToken: string; expiresAt: string | null; accountId: string | null } | { works: false; dead: boolean; error: string };
// A legacy user's Canvas address as a connection stores it ("school.instructure.com").
const hostOf = (user: LegacyUser) => (user.canvasDomain ? user.canvasDomain.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase() : domain);

const legacy = await readLegacy(importAll ? undefined : `https://${domain}`);
// A fresh copy of production: its phone numbers aren't moved again, and the dry run applies the move to it.
const copy = exportProduction();
const taken = new Set((copy.prepare("SELECT address FROM contacts").all() as { address: string }[]).map((row) => row.address));
const secrets = { ...readEnv(`${homedir()}/secrets/canvas-legacy.env`), ...readEnv(".dev.vars") };
if (!secrets.CANVAS_CLIENT_SECRET || !secrets.CONNECTIONS_KEY) throw new Error("needs CANVAS_CLIENT_SECRET (~/secrets/canvas-legacy.env) and CONNECTIONS_KEY (.dev.vars)");
const logins = await testLogins(legacy);

const sql: string[] = [];
const skipped: Record<string, number> = {};
const counts: Record<string, number> = {};
const tally = (key: string) => (counts[key] = (counts[key] ?? 0) + 1);
const moved: string[] = [];
const held: string[] = []; // imported with a working Canvas login, held until slice 3 starts their lists

for (const user of legacy) {
  const phone = user.phone?.trim() ?? "";
  // A US number, or another country's (+44...), which legacy keeps as typed.
  const skip = !/^\+\d{11,14}$/.test(phone) ? "no usable phone" : taken.has(phone) ? (importAll ? "already on MyTextMate" : "already on MyTextMate (a tester)") : null;
  if (skip) {
    skipped[skip] = (skipped[skip] ?? 0) + 1;
    continue;
  }
  taken.add(phone);
  const id = crypto.randomUUID();
  moved.push(id);

  // A row holds only what the student chose: a legacy value equal to our default is left empty (decided 2026-10-30).
  const timeZone = user.timeZone?.trim() || DEFAULT_TIME_ZONE;
  const sendTime = `${String(user.runTime ?? 8).padStart(2, "0")}:00`;
  const skipDays = [...new Set(user.skipDaysOfWeek ?? [])].filter((day) => day >= 0 && day <= 6).sort();
  const lookAheadDays = user.maxDays ?? DEFAULT_LOOK_AHEAD_DAYS;
  const maxItems = Math.min(Math.max(user.maxAssignments ?? DEFAULT_MAX_ITEMS, 1), 20);
  // "Good morning", "Good afternoon" and "Good evening" become none, which follows the send time. None saved is legacy's
  // default, "Hi", so nothing changes (decided 2026-11-01).
  const greeting = shortWords(user.greeting ?? "Hi");
  const keptGreeting = greeting && !/^good (morning|afternoon|evening)$/i.test(greeting) ? greeting : null;
  // The name legacy texted: `name`, the one the student picked. `firstName` is the legal first name from Canvas, which
  // legacy never texted (moving it greeted 307 students by a name they didn't choose, found 2026-11-06). Kept whole, as
  // legacy texted it.
  const name = user.name?.trim() || null;
  // Inactive subscriptions get no texts from legacy, so they move opted out, like STOP.
  const optedOut = importAll ? !!user.textsPaused : user.textsPaused || user.subscriptionStatus !== "active";
  const muted: Muted = {};
  if (user.skipClasses?.length) muted.classes = user.skipClasses;
  if (user.skipGroups?.length) muted.groups = user.skipGroups;
  if (user.skipTypes?.length) muted.types = user.skipTypes;
  if (user.skipEvents?.length) muted.events = user.skipEvents;
  const hid = Object.keys(muted).length > 0;
  // Imported quietly, nobody is scheduled: the scheduler starts them once they've been texted or texted in.
  const next = optedOut || importAll ? null : nextSendAt({ sendTime, timeZone, skipDays }, now);
  const ahead = (user.manualAssignments ?? []).filter((event) => event.name?.trim() && event.date && new Date(event.date) > now);
  // Importing every school, someone who opted out keeps no Canvas login: nothing will ever be pulled for them.
  const login = importAll && optedOut ? undefined : logins.get(user.id);
  // Nothing to list but a dead or missing Canvas login: quiet, like legacy's empty list, so no "All clear" goes out.
  const quiet = importAll || user.plannerEmpty || (!login?.works && !ahead.length);

  const row = {
    id,
    sendTime: sendTime === DEFAULT_SEND_TIME ? null : sendTime,
    skipDays: JSON.stringify(skipDays) === JSON.stringify(DEFAULT_SKIP_DAYS) ? null : JSON.stringify(skipDays),
    timeZone: timeZone === DEFAULT_TIME_ZONE ? null : timeZone,
    lookAheadDays: lookAheadDays === DEFAULT_LOOK_AHEAD_DAYS ? null : lookAheadDays,
    maxItems: maxItems === DEFAULT_MAX_ITEMS ? null : maxItems,
    showClass: user.includeClass === false ? 0 : null,
    greeting: keptGreeting,
    name,
    optedOut: optedOut ? 1 : 0,
    muted: JSON.stringify(muted),
    // Someone who already hid things never needs the hide tip.
    featuresUsed: JSON.stringify(hid ? ["hide"] : []),
    quietKey: quiet ? "clear" : null,
    // Lists like legacy's on move day: no tips until a /reflect turns them on (decided 2026-11-01).
    tipsHeld: importAll ? 0 : 1,
    nextSendAt: next?.toISOString() ?? null,
    // For the school's usage report only, never texted (school reports slice 2, 2026-11-09): legacy's legal name and
    // email from Canvas, its start date, and, for a student already inactive there, the day legacy last changed them.
    ...(importAll
      ? { legalName: null, schoolEmail: null, signedUpAt: user.createTime ?? null, inactiveSince: null, importedAt: now.toISOString() }
      : schoolReport(user, optedOut || quiet)),
  };
  sql.push(insert("users", row), insert("contacts", { userId: id, output: "Bandwidth", address: phone }));

  // Texted events still ahead; past ones would be deleted within a minute anyway.
  for (const event of ahead) {
    sql.push(insert("events", { id: crypto.randomUUID(), userId: id, title: event.name!.trim(), dateTime: new Date(event.date!).toISOString(), input: "legacy" }));
    tally("texted events still ahead");
  }

  // A working login moves with a fresh access token; a dead one keeps its old tokens, marked broken so pulls skip it
  // and no reconnect text goes out. Either way it's encrypted, as the Worker saves one.
  if (login) {
    const connection = login.works
      ? { accessToken: await encrypt(secrets.CONNECTIONS_KEY, login.accessToken), expiresAt: login.expiresAt, accountId: login.accountId, brokenAt: importAll ? now.toISOString() : null }
      : { accessToken: await encrypt(secrets.CONNECTIONS_KEY, user.canvasToken || "none"), expiresAt: null, accountId: null, brokenAt: now.toISOString() };
    const refreshToken = user.canvasRefreshToken ? await encrypt(secrets.CONNECTIONS_KEY, user.canvasRefreshToken) : null;
    sql.push(insert("connections", { userId: id, input: "canvas", domain: hostOf(user), ...connection, refreshToken }));
    if (importAll && login.works && !optedOut) held.push(id);
    tally(login.works ? "Canvas login works" : login.dead ? "Canvas login dead (moves broken, no text)" : `Canvas login couldn't be tested: ${login.error}`);
    if (login.works && !optedOut && quiet) tally("Canvas login works, but quiet (legacy's list was empty)");
  } else tally("no Canvas login saved");
  if (!optedOut && quiet && !user.plannerEmpty) tally("texted daily, made quiet (no working login, nothing texted ahead)");

  tally(optedOut ? "opted out" : "texted daily");
  if (!optedOut && row.quietKey) tally("texted daily, but quiet (legacy's list was empty)");
  if (row.sendTime) tally("own send time");
  if (row.timeZone) tally("own time zone");
  if (row.skipDays) tally("skip days");
  if (row.lookAheadDays) tally("own days ahead");
  if (row.maxItems) tally("own max items");
  if (row.showClass === 0) tally("classes off");
  if (row.greeting) tally("own greeting");
  if (user.greeting && !greeting) tally("greeting dropped (not 1 to 3 words of letters)");
  if (hid) tally("hid something");
}

const file = `${folder}/move.sql`;
writeFileSync(file, `${sql.join("\n")}\n`);
if (importAll) writeFileSync(`${folder}/held.txt`, `${held.join("\n")}\n`);
console.log(`${legacy.length} legacy students at ${domain}; ${moved.length} to move, in ${file}`);
for (const [reason, n] of Object.entries(skipped)) console.log(`  skipped, ${reason}: ${n}`);
for (const [key, n] of Object.entries(counts).sort()) console.log(`  ${key}: ${n}`);

if (dryRun) {
  // Applied to the copy of production in one transaction, then every moved student read back as the Worker reads them.
  copy.exec("BEGIN");
  copy.exec(readFileSync(file, "utf8"));
  copy.exec("COMMIT");
  const { db } = fakeD1(copy);
  let unreadable = 0;
  let noContact = 0;
  let working = 0;
  for (const id of moved) {
    const user = await findUser(db, id);
    const optedOut = (copy.prepare("SELECT optedOut FROM users WHERE id = ?").get(id) as { optedOut: number }).optedOut;
    if (!user && !optedOut) unreadable++;
    if ((await listContacts(db, id)).length !== 1) noContact++;
    const connection = await findConnection(db, id, "canvas");
    if (connection && !connection.brokenAt) working++;
  }
  const total = (copy.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
  console.log(`Dry run on ${folder}/copy.db: ${total} users in all; ${unreadable} moved students unreadable, ${noContact} without exactly 1 contact, ${working} working Canvas logins`);
  // Imported quietly: each one's daily list must be the quiet one already marked as said, so nothing would go out.
  let wouldText = 0;
  if (importAll) {
    for (const id of moved) {
      const user = await findUser(db, id);
      if (!user) continue; // opted out
      const digest = await buildDigest(db, user, now, { withTip: true });
      if (!digest.quiet || digest.quiet !== user.quietKey) wouldText++;
    }
    const imported = new Set(moved);
    const scheduled = (await listUnscheduledUsers(db)).filter((user) => imported.has(user.id)).length;
    wouldText += scheduled;
    console.log(`  imported and texted by tomorrow's lists: ${wouldText - scheduled}, picked up by the scheduler: ${scheduled} (both must be 0); held with a working Canvas login: ${held.length}`);
  }
  if (unreadable || noContact || wouldText || (importAll && working)) process.exit(1);
}

// Tests every saved Canvas login, 10 at a time, by legacy user ID. Importing every school, only the accounts that would
// move and haven't opted out are tested, and each school's first login goes alone: if Canvas refuses our key there (401),
// the rest of that school's logins are dead without being tried. A school whose key is known to be off but answers 400
// invalid_grant (NSU, 2026-11-14: all its logins were tried once that way) is named with --key-off, and none of its
// logins are tried.
async function testLogins(users: LegacyUser[]): Promise<Map<string, Login>> {
  const results = new Map<string, Login>();
  const testable = users.filter((user) =>
    importAll ? (user.canvasRefreshToken || user.canvasToken) && user.canvasDomain && !user.textsPaused && !taken.has(user.phone?.trim() ?? "") : user.canvasRefreshToken,
  );
  const queue: LegacyUser[] = [];
  if (importAll) {
    const bySchool = Map.groupBy(testable, hostOf);
    for (const [host, school] of bySchool) {
      if (keyOff.has(host)) {
        for (const user of school) results.set(user.id, { works: false, dead: true, error: "key off" });
        continue;
      }
      const [first, ...rest] = school;
      const login = await testLogin(first);
      results.set(first.id, login);
      if (!login.works && login.error === "key off") for (const user of rest) results.set(user.id, login);
      else queue.push(...rest);
    }
  } else queue.push(...testable);
  const worker = async () => {
    for (let user = queue.shift(); user; user = queue.shift()) results.set(user.id, await testLogin(user));
  };
  await Promise.all(Array.from({ length: 10 }, worker));
  return results;
}

// One refresh, as the Worker's pull does it (see accessToken in src/integrations/canvas/pull.ts). A revoked or unknown
// refresh token is 400 "invalid_grant": dead. A 401 means our key itself was refused, which would hit every student, so
// the move stops; importing every school, it means that school's key is off. A pasted token (no refresh token) is
// tested by the status of a HEAD request alone, so no student data is read: 401 or 404 is dead. Anything else (an
// outage, a timeout) is tried 3 times, then left as couldn't tell.
async function testLogin(user: LegacyUser): Promise<Login> {
  const host = hostOf(user);
  let error = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((wait) => setTimeout(wait, 2000 * attempt));
    try {
      if (!user.canvasRefreshToken) {
        const response = await fetch(`https://${host}/api/v1/users/self`, {
          method: "HEAD",
          headers: { "User-Agent": USER_AGENT, authorization: `Bearer ${user.canvasToken}` },
          signal: AbortSignal.timeout(15_000),
        });
        if (response.ok) return { works: true, accessToken: user.canvasToken!, expiresAt: null, accountId: null };
        if (response.status === 401 || response.status === 404) return { works: false, dead: true, error: `${response.status}` };
        error = `${response.status}`;
        continue;
      }
      const response = await fetch(`https://${host}/login/oauth2/token`, {
        method: "POST",
        headers: { "User-Agent": USER_AGENT },
        body: new URLSearchParams({ grant_type: "refresh_token", client_id: CANVAS_CLIENT_ID, client_secret: secrets.CANVAS_CLIENT_SECRET, redirect_uri: RETURN, refresh_token: user.canvasRefreshToken }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = await response.text();
      if (response.status === 401 && importAll) return { works: false, dead: true, error: "key off" };
      if (response.status === 401) throw new Error(`Canvas refused our key (401): stopping the move. ${body.slice(0, 200)}`);
      if (response.status === 400 && /"error"\s*:\s*"invalid_grant"/.test(body)) return { works: false, dead: true, error: "invalid_grant" };
      if (response.ok) {
        const tokens = JSON.parse(body) as { access_token: string; expires_in?: number; user?: { id: number | string } };
        const expiresAt = tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null;
        return { works: true, accessToken: tokens.access_token, expiresAt, accountId: tokens.user?.id === undefined ? null : String(tokens.user.id) };
      }
      error = `${response.status}`;
    } catch (thrown) {
      if (thrown instanceof Error && thrown.message.startsWith("Canvas refused our key")) throw thrown;
      error = thrown instanceof Error ? thrown.name : String(thrown);
    }
  }
  return { works: false, dead: false, error };
}

// Copies production into <folder>/copy.db, fresh each run.
function exportProduction(): DatabaseSync {
  const dump = `${folder}/production.sql`;
  const args = ["wrangler", "d1", "export", "mytextmate", "--remote", "--output", dump];
  const result = process.platform === "win32" ? spawnSync(`npx ${args.join(" ")}`, { shell: true, encoding: "utf8" }) : spawnSync("npx", args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`wrangler export failed: ${result.stderr || result.stdout}`);
  const path = `${folder}/copy.db`;
  if (existsSync(path)) writeFileSync(path, "");
  // The export creates users after the tables that point to it, so foreign keys are checked only once it's loaded, as D1
  // checks the move.
  const copy = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  copy.exec(readFileSync(dump, "utf8"));
  // Migrations production hasn't had yet, as move day applies them before the move.
  const applied = new Set((copy.prepare("SELECT name FROM d1_migrations").all() as { name: string }[]).map((row) => row.name));
  for (const migration of readdirSync("migrations").sort().filter((name) => !applied.has(name))) {
    copy.exec(readFileSync(`migrations/${migration}`, "utf8"));
    console.log(`  applied to the copy, not yet to production: ${migration}`);
  }
  copy.exec("PRAGMA foreign_keys = ON");
  return copy;
}

// One INSERT, with every value quoted for SQLite.
function insert(table: string, row: Record<string, string | number | null>): string {
  const value = (each: string | number | null) => (each === null ? "NULL" : typeof each === "number" ? String(each) : `'${each.replace(/'/g, "''")}'`);
  return `INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.values(row).map(value).join(", ")});`;
}

// A greeting as texting one sets it (see shortWords in the interpreter): up to 3 words of letters, 30 characters at most.
function shortWords(text: string): string | undefined {
  const trimmed = text.trim().replace(/^[^\p{L}]+|[^\p{L}.]+$/gu, "").replace(/\s+/g, " ");
  return trimmed && trimmed.length <= 30 && trimmed.split(" ").length <= 3 && /^[\p{L}' .-]+$/u.test(trimmed) ? trimmed : undefined;
}
