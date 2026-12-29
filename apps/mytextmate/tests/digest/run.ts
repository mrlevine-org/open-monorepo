// Checks that every due digest goes out exactly once, even when the database fails at the worst moment
// (load test of 2026-10-25: a brief error right after the daily lock lost 1 digest in 2,000). Fake sends only.
//   npm run test:digest

import { readFileSync } from "node:fs";
import { buildDigest, PullFailed, queueDueDigests, sendQueuedDigest } from "../../src/core/digest.ts";
import { handleIncoming } from "../../src/core/handleIncoming.ts";
import type { Interpreter, InterpreterContext } from "../../src/core/interpreter.ts";
import { readNumbers } from "../../src/core/numbers.ts";
import { rollPastRepeats, sendDueReminders } from "../../src/core/reminders.ts";
import { deleteInactiveUsers, findOrCreateUser, findUser, recordDelivery } from "../../src/core/store.ts";
import { sendQueued } from "../../src/core/send.ts";
import type { Output } from "../../src/core/output.ts";
import { bandwidthConfig } from "../../src/integrations/bandwidth/client.ts";
import { parseBandwidthCallbacks, parseBandwidthDeliveries } from "../../src/integrations/bandwidth/input.ts";
import { bandwidthOutput } from "../../src/integrations/bandwidth/output.ts";
import { withLabels } from "../../src/integrations/canvas/labels.ts";
import { NUDGE, queueCanvasNudges } from "../../src/integrations/canvas/nudge.ts";
import { THANKS, queueInviteThanks } from "../../src/thanks.ts";
import { sendWinbackInvite } from "../../src/winback.ts";
import { classLabel, itemEnds } from "../../src/core/format.ts";
import { examHeadsUp, isExam } from "../../src/core/exams.ts";
import type { StoredEvent } from "../../src/core/store.ts";
import type { Action } from "../../src/core/actions.ts";
import { toLocal } from "../../src/core/time.ts";
import { fakeD1 } from "./fakeD1.ts";

const DUE_AT = "2026-10-26T12:00:00.000Z"; // 8:00 AM in New York
const NOW = new Date("2026-10-26T12:00:30.000Z");

// One student due at 8 AM, with one event, and an output that counts what it sends.
function setUp() {
  const fake = fakeD1();
  fake.sqlite.exec(`
    INSERT INTO users (id, nextSendAt, queuedFor) VALUES ('student', '${DUE_AT}', '${DUE_AT}');
    INSERT INTO contacts (userId, output, address) VALUES ('student', 'Test', '+15550000000');
    INSERT INTO events (id, userId, title, dateTime, input) VALUES ('quiz', 'student', 'Bio quiz', '2026-10-27T13:00:00.000Z', 'test');
  `);
  const sent: string[] = [];
  const output: Output = { name: "Test", send: async (_address, body) => (sent.push(body), { id: `test-${sent.length}` }) };
  // One delivery of the queue message; a throw means the queue would retry it.
  const deliver = async () => {
    try {
      await sendQueuedDigest({ db: fake.db, outputs: { Test: output }, digest: { userId: "student", dueAt: DUE_AT }, now: NOW });
      return "ok";
    } catch {
      return "retry";
    }
  };
  const digestRows = () => fake.sqlite.prepare("SELECT status FROM messages WHERE kind = 'digest'").all() as { status: string }[];
  const nextSendAt = () => (fake.sqlite.prepare("SELECT nextSendAt FROM users").get() as { nextSendAt: string }).nextSendAt;
  // A user's featuresUsed or tipsShown, sorted, e.g. "done,todo".
  const list = (column: "featuresUsed" | "tipsShown") =>
    (JSON.parse((fake.sqlite.prepare(`SELECT ${column} AS list FROM users`).get() as { list: string }).list) as string[]).sort().join(",");
  const lists = () => `used ${list("featuresUsed")}, shown ${list("tipsShown")}`;
  return { fake, sent, deliver, digestRows, nextSendAt, list, lists };
}

// The migration's fill-in of features existing users already know, run again on rows added after setUp.
const tipsMigration = readFileSync("migrations/0015_tips.sql", "utf8");
const backfill = tipsMigration.slice(tipsMigration.indexOf("UPDATE users"));

const cases: { name: string; run: () => Promise<string | undefined> }[] = [
  {
    // Re-engagement slice 1 (2026-11-14): an imported legacy account isn't scheduled until MyTextMate has texted them or
    // they've texted in, so thousands of quiet lists aren't built and dropped beside our partner school's every morning.
    name: "an imported legacy account gets no send time until a text, in or out, is in its thread; a new user gets one at once",
    async run() {
      const fake = fakeD1();
      fake.sqlite.exec(`
        INSERT INTO users (id, importedAt) VALUES ('imported', '2026-11-14T00:00:00.000Z');
        INSERT INTO users (id) VALUES ('new');
      `);
      const at = (id: string) => (fake.sqlite.prepare("SELECT nextSendAt FROM users WHERE id = ?").get(id) as { nextSendAt: string | null }).nextSendAt;
      const queue = async () => {};
      await queueDueDigests({ db: fake.db, queue, now: NOW });
      const before = { imported: at("imported"), new: at("new") };
      fake.sqlite.exec("INSERT INTO messages (id, userId, direction, kind, channel) VALUES ('m1', 'imported', 'out', 'note', 'Test')");
      await queueDueDigests({ db: fake.db, queue, now: NOW });
      const ok = before.imported === null && before.new !== null && at("imported") !== null;
      return ok ? undefined : JSON.stringify({ before, after: at("imported") });
    },
  },
  {
    name: "a normal digest goes out once",
    async run() {
      const t = setUp();
      await t.deliver();
      return check(t.sent.length === 1 && t.digestRows().length === 1 && t.nextSendAt() > DUE_AT, t);
    },
  },
  {
    // One curly quote makes a whole text cost twice the segments, and iPhones type them on their own (2026-10-29).
    name: "lookalikes, accents and emoji go out plain ASCII, and the thread keeps what was sent",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`UPDATE events SET title = 'José’s “bio” quiz — ch. 4… 😜'`);
      await t.deliver();
      const saved = (t.fake.sqlite.prepare("SELECT body FROM messages WHERE kind = 'digest'").get() as { body: string }).body;
      const ok = t.sent[0]?.includes(`Jose's "bio" quiz - ch. 4...`) && saved === t.sent[0] && /^[\x00-\x7F]*$/.test(saved);
      return ok ? undefined : `sent ${JSON.stringify(t.sent)}, saved ${JSON.stringify(saved)}`;
    },
  },
  {
    // A long list is cut after an item and says how many are left (2026-10-29), at Bandwidth's 1,500 characters: 10 segments
    // at most, since AT&T refused one of 11 (2026-11-02).
    name: "a list too long for the output is cut after an item, with how many more",
    async run() {
      const t = setUp();
      const rows = Array.from({ length: 150 }, (_, i) => `('e${i}', 'student', 'Chapter ${i} reading notes', '2026-10-${27 + (i % 5)}T${String(13 + (i % 9)).padStart(2, "0")}:00:00.000Z', 'test')`);
      // No item cap, so the list runs past what one text holds.
      t.fake.sqlite.exec(`UPDATE users SET maxItems = 0; INSERT INTO events (id, userId, title, dateTime, input) VALUES ${rows.join(", ")}`);
      const sent: string[] = [];
      const output: Output = { name: "Test", maxLength: bandwidthOutput(bandwidthConfig({} as never)).maxLength, send: async (_address, body) => (sent.push(body), { id: "long" }) };
      await sendQueuedDigest({ db: t.fake.db, outputs: { Test: output }, digest: { userId: "student", dueAt: DUE_AT }, now: NOW });
      const body = sent[0] ?? "";
      const ends = itemEnds(body.split("\n"));
      const shown = ends.filter(Boolean).length;
      const more = Number(body.match(/\n\+(\d+) more$/)?.[1]);
      // It ends on an item's title line, never a date line left behind, then "+N more".
      const ok = body.length <= 1500 && ends.at(-2) === true && shown + more === 151;
      return ok ? undefined : `length ${body.length}, shown ${shown}, more ${more}, ends ${JSON.stringify(body.slice(-60))}`;
    },
  },
  {
    // To-dos have blank lines between them (2026-11-06), so a cut among them must still count each one left out. 50, the
    // most to-dos a list loads, is still too long for one text.
    name: "a list cut among to-dos counts each to-do left out",
    async run() {
      const t = setUp();
      const rows = Array.from({ length: 50 }, (_, i) => `('t${i}', 'student', 'Read chapter ${i} and take notes', NULL, 'test')`);
      t.fake.sqlite.exec(`UPDATE users SET maxItems = 0; INSERT INTO events (id, userId, title, dateTime, input) VALUES ${rows.join(", ")}`);
      const sent: string[] = [];
      const output: Output = { name: "Test", maxLength: bandwidthOutput(bandwidthConfig({} as never)).maxLength, send: async (_address, body) => (sent.push(body), { id: "long" }) };
      await sendQueuedDigest({ db: t.fake.db, outputs: { Test: output }, digest: { userId: "student", dueAt: DUE_AT }, now: NOW });
      const body = sent[0] ?? "";
      const shown = (body.match(/^- Read chapter/gm) ?? []).length;
      const more = Number(body.match(/\n\+(\d+) more$/)?.[1]);
      const ok = body.length <= 1500 && body.includes("To do:\n- Read chapter 0 and take notes\n- Read chapter") && shown + more === 50;
      return ok ? undefined : `length ${body.length}, shown ${shown}, more ${more}, ends ${JSON.stringify(body.slice(-60))}`;
    },
  },
  {
    // A pull (like Canvas) that throws must not cost the student their list (2026-10-28).
    name: "a failed pull still sends the digest, after a working pull ran",
    async run() {
      const t = setUp();
      const ran: string[] = [];
      const pulls = [
        async () => {
          throw new Error("Canvas is down");
        },
        async (_db: D1Database, userId: string) => void ran.push(userId),
      ];
      const output: Output = { name: "Test", send: async (_address, body) => (t.sent.push(body), { id: "pulled" }) };
      const error = console.error;
      console.error = () => {};
      await sendQueuedDigest({ db: t.fake.db, outputs: { Test: output }, digest: { userId: "student", dueAt: DUE_AT }, now: NOW, pulls });
      console.error = error;
      return check(t.sent.length === 1 && ran.join() === "student", t);
    },
  },
  {
    // An input that didn't answer holds the list for a retry; on the last try it goes out with a note (2026-10-30).
    name: "a pull that didn't answer holds the digest, then sends it with a note and no tip on the last try",
    async run() {
      const t = setUp();
      const pulls = [
        async () => {
          throw new PullFailed("Canvas", "Canvas /api/v1/courses: 503");
        },
      ];
      const output: Output = { name: "Test", send: async (_address, body) => (t.sent.push(body), { id: "noted" }) };
      const send = (lastTry: boolean) =>
        sendQueuedDigest({ db: t.fake.db, outputs: { Test: output }, digest: { userId: "student", dueAt: DUE_AT }, now: NOW, pulls, lastTry });
      const error = console.error;
      console.error = () => {};
      const first = await send(false);
      const heldUntil = t.nextSendAt();
      const sentBefore = t.sent.length;
      await send(true);
      console.error = error;
      const ok =
        first === "retry" && sentBefore === 0 && heldUntil === DUE_AT && t.nextSendAt() !== DUE_AT &&
        t.sent.length === 1 && t.sent[0].includes("Bio quiz") && t.sent[0].endsWith("\n\nCanvas didn't answer just now, so check it for anything new.") &&
        t.list("tipsShown") === "";
      return ok ? undefined : `first ${first}, held ${heldUntil}, sent ${JSON.stringify(t.sent)}, ${t.lists()}`;
    },
  },
  {
    // "All clear" claims nothing is coming up, which a failed pull can't know (2026-10-30).
    name: "with nothing saved, a failed pull says it can't tell, never all clear, even after an all-clear went out",
    async run() {
      const t = setUp();
      // A pull runs only for a working connection.
      t.fake.sqlite.exec(`DELETE FROM events; UPDATE users SET quietKey = 'clear';
        INSERT INTO connections (userId, input, domain, accessToken) VALUES ('student', 'canvas', 'rvsu.instructure.com', 'x')`);
      const pulls = [
        async () => {
          throw new PullFailed("Canvas", "timeout");
        },
      ];
      const output: Output = { name: "Test", send: async (_address, body) => (t.sent.push(body), { id: "noted" }) };
      const error = console.error;
      console.error = () => {};
      await sendQueuedDigest({ db: t.fake.db, outputs: { Test: output }, digest: { userId: "student", dueAt: DUE_AT }, now: NOW, pulls });
      console.error = error;
      const ok = t.sent.length === 1 && t.sent[0] === "Canvas didn't answer just now, so I can't tell what's coming up. Check it today.";
      return ok ? undefined : `sent ${JSON.stringify(t.sent)}`;
    },
  },
  {
    // Only an input that didn't answer is retried: our own bug in a pull must not hold every list (2026-10-30).
    name: "a pull that fails another way doesn't hold the digest",
    async run() {
      const t = setUp();
      const pulls = [
        async () => {
          throw new Error("a bug of ours");
        },
      ];
      const output: Output = { name: "Test", send: async (_address, body) => (t.sent.push(body), { id: "plain" }) };
      const error = console.error;
      console.error = () => {};
      const result = await sendQueuedDigest({ db: t.fake.db, outputs: { Test: output }, digest: { userId: "student", dueAt: DUE_AT }, now: NOW, pulls, lastTry: false });
      console.error = error;
      return result !== "retry" && t.sent.length === 1 && !t.sent[0].includes("didn't answer") ? undefined : `result ${result}, sent ${JSON.stringify(t.sent)}`;
    },
  },
  {
    name: "the same queue message twice still sends once",
    async run() {
      const t = setUp();
      await t.deliver();
      await t.deliver();
      return check(t.sent.length === 1 && t.digestRows().length === 1, t);
    },
  },
  {
    name: "an error after the lock, before sending: the retry sends it",
    async run() {
      const t = setUp();
      t.fake.failOnce(/FROM contacts/);
      const first = await t.deliver();
      if (first !== "retry" || t.sent.length !== 0) return `first try should fail and send nothing, got ${first} and ${t.sent.length} sent`;
      await t.deliver();
      return check(t.sent.length === 1 && t.digestRows().length === 1 && t.nextSendAt() > DUE_AT, t);
    },
  },
  {
    name: "an error while building the digest: the retry sends it",
    async run() {
      const t = setUp();
      t.fake.failOnce(/FROM events/);
      await t.deliver();
      await t.deliver();
      return check(t.sent.length === 1 && t.digestRows().length === 1, t);
    },
  },
  {
    name: "an error saving the sent text: saved on a second try, never sent twice",
    async run() {
      const t = setUp();
      t.fake.failOnce(/INSERT INTO messages/);
      await t.deliver();
      await t.deliver();
      return check(t.sent.length === 1 && t.digestRows().length === 1 && t.digestRows()[0].status === "sent", t);
    },
  },
  {
    // Found 2026-11-04: a retried text that went out but couldn't be saved as sent stayed queued and went out again.
    name: "a retried text that can't be saved as sent stays 'sending' and never goes out again",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`INSERT INTO messages (id, userId, direction, kind, channel, body, status, attempts, createdAt)
        VALUES ('late', 'student', 'out', 'note', 'Test', 'Hello', 'queued', 0, '${NOW.toISOString()}')`);
      const sent: string[] = [];
      const output: Output = { name: "Test", send: async (_address, body) => (sent.push(body), { id: "test" }) };
      // The database fails the next 2 status writes, whatever they are.
      t.fake.failOnce(/UPDATE messages SET status/, 2);
      for (let minute = 0; minute < 3; minute++) await sendQueued({ db: t.fake.db, outputs: { Test: output }, now: NOW }).catch(() => {});
      const row = t.fake.sqlite.prepare("SELECT status FROM messages WHERE id = 'late'").get() as { status: string };
      return sent.length === 1 && row.status === "sending" ? undefined : `${sent.length} sent, status ${row.status}`;
    },
  },
  {
    // #765: a queued text with a sendAfter still ahead waits, then goes out at that time without "Sorry, this is late".
    name: "a queued text waits for its sendAfter, then goes out on time",
    async run() {
      const t = setUp();
      const due = new Date(NOW.getTime() + 60 * 60_000);
      t.fake.sqlite.exec(`INSERT INTO messages (id, userId, direction, kind, channel, body, status, attempts, createdAt, sendAfter)
        VALUES ('later', 'student', 'out', 'note', 'Test', 'Hello', 'queued', 0, '${NOW.toISOString()}', '${due.toISOString()}')`);
      const sent: string[] = [];
      const output: Output = { name: "Test", send: async (_address, body) => (sent.push(body), { id: "test" }) };
      await sendQueued({ db: t.fake.db, outputs: { Test: output }, now: NOW });
      const early = sent.length;
      await sendQueued({ db: t.fake.db, outputs: { Test: output }, now: new Date(due.getTime() + 30_000) });
      return early === 0 && sent.length === 1 && sent[0] === "Hello" ? undefined : JSON.stringify({ early, sent });
    },
  },
  {
    // Security follow-up 3 (2026-11-05): 2 years with no text in and none sent deletes an account and all it holds; an
    // opted-out number is kept only so it's never texted again, and its new account starts opted out.
    name: "accounts unused for 2 years are deleted, keeping only opted-out numbers",
    async run() {
      const t = setUp(); // 'student', created now, stays
      const OLD = "2023-01-01T00:00:00.000Z";
      const RECENT = "2026-10-01T00:00:00.000Z";
      t.fake.sqlite.exec(`
        INSERT INTO users (id, optedOut, createdAt) VALUES ('gone', 0, '${OLD}'), ('stopped', 1, '${OLD}'), ('active', 0, '${OLD}');
        INSERT INTO contacts (userId, output, address) VALUES ('gone', 'Test', '+15550000001'), ('stopped', 'Test', '+15550000002'), ('active', 'Test', '+15550000003');
        INSERT INTO events (id, userId, title, input) VALUES ('e1', 'gone', 'Old thing', 'test'), ('e2', 'stopped', 'Old thing', 'test');
        INSERT INTO messages (id, userId, direction, kind, channel, body, createdAt) VALUES ('m1', 'gone', 'in', 'text', 'Test', 'hi', '${OLD}'),
          ('m2', 'active', 'in', 'text', 'Test', 'hi', '${RECENT}');
        INSERT INTO feedback (id, userId, body) VALUES ('f1', 'gone', 'nice');
      `);
      const deleted = await deleteInactiveUsers(t.fake.db, new Date(NOW.getTime() - 730 * 86_400_000));
      const ids = (t.fake.sqlite.prepare("SELECT id FROM users ORDER BY id").all() as { id: string }[]).map((row) => row.id).join(",");
      const left = ["events", "contacts", "messages", "feedback"].map(
        (table) => (t.fake.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE userId IN ('gone', 'stopped')`).get() as { n: number }).n,
      );
      const kept = (t.fake.sqlite.prepare("SELECT address FROM optOuts").all() as { address: string }[]).map((row) => row.address).join(",");
      // The opted-out number texts again: a new account, opted out, and the kept number goes.
      const optedOut = (id: string) => (t.fake.sqlite.prepare("SELECT optedOut FROM users WHERE id = ?").get(id) as { optedOut: number }).optedOut;
      const { user, isNew } = await findOrCreateUser(t.fake.db, "Test", "+15550000002");
      const keptAfter = (t.fake.sqlite.prepare("SELECT COUNT(*) AS n FROM optOuts").get() as { n: number }).n;
      // Anyone else who texts in starts opted in.
      const other = await findOrCreateUser(t.fake.db, "Test", "+15550000009");
      const ok =
        deleted === 2 && ids === "active,student" && left.every((n) => n === 0) && kept === "+15550000002" &&
        isNew && optedOut(user.id) === 1 && keptAfter === 0 && optedOut(other.user.id) === 0;
      return ok ? undefined : JSON.stringify({ deleted, ids, left, kept, isNew, optedOut: optedOut(user.id), keptAfter, other: optedOut(other.user.id) });
    },
  },

  // Tips by moment (Mr. Levine, 2026-11-02): a tip shows only when its moment comes, each once, at most one a week, and
  // never for a feature already used. NOW is 8:00 AM in New York.
  {
    name: "the done tip waits for a to-do that has sat 3+ days, names it, and starts the week",
    async run() {
      const fresh = setUp();
      fresh.fake.sqlite.exec("INSERT INTO events (id, userId, title, input, createdAt) VALUES ('invite', 'student', 'Send the invite', 'test', '2026-10-25T12:00:00.000Z')");
      await fresh.deliver();
      const stale = setUp();
      stale.fake.sqlite.exec("INSERT INTO events (id, userId, title, input, createdAt) VALUES ('invite', 'student', 'Send the invite', 'test', '2026-10-22T12:00:00.000Z')");
      await stale.deliver();
      const lastTipAt = (stale.fake.sqlite.prepare("SELECT lastTipAt FROM users").get() as { lastTipAt: string | null }).lastTipAt;
      const ok =
        !fresh.sent[0]?.includes("Tip:") && fresh.lists() === "used , shown " &&
        stale.sent[0]?.endsWith('Tip: done with Send the invite? Reply "done send the invite" to clear it.') && stale.lists() === "used , shown done" && lastTipAt === NOW.toISOString();
      return ok ? undefined : `fresh ${JSON.stringify(fresh.sent)}, stale ${JSON.stringify(stale.sent)}, ${stale.lists()}, lastTipAt ${lastTipAt}`;
    },
  },
  {
    // The clear tip comes on a day with an appointment, at least an hour away, so the text can come an hour before
    // (decided 2026-11-02). A task, an appointment tomorrow, a Canvas item or an all-day event isn't its moment.
    name: "the remind tip waits for an appointment today at least an hour away, never a task, Canvas item or all-day event",
    async run() {
      const tip = async (rows: string) => {
        const t = setUp();
        t.fake.sqlite.exec(rows);
        await t.deliver();
        return t.sent[0]?.match(/Tip: .*/)?.[0] ?? null;
      };
      const row = (id: string, title: string, at: string, extra = "") =>
        `INSERT INTO events (id, userId, title, dateTime, input, appointment${extra ? ", " + extra.split("=")[0] : ""}) VALUES ('${id}', 'student', '${title}', '${at}', 'test', ${id === "task" ? 0 : 1}${extra ? ", " + extra.split("=")[1] : ""});`;
      const today = await tip(row("dentist", "Dentist", "2026-10-26T15:00:00.000Z"));
      const tooSoon = await tip(row("dentist", "Dentist", "2026-10-26T12:30:00.000Z"));
      const task = await tip(row("task", "Call the bank", "2026-10-26T15:00:00.000Z"));
      const tomorrow = await tip(row("dentist", "Dentist", "2026-10-27T15:00:00.000Z"));
      const canvas = await tip(row("lab", "Lab 3", "2026-10-26T15:00:00.000Z", "externalId='assignment:3'"));
      const allDay = await tip(row("pack", "Pack", "2026-10-27T03:59:00.000Z", "allDay=1"));
      const ok =
        today === 'Tip: want a separate text an hour before Dentist? Reply "remind me about dentist".' &&
        [tooSoon, task, tomorrow, canvas, allDay].every((text) => text === null);
      return ok ? undefined : JSON.stringify({ today, tooSoon, task, tomorrow, canvas, allDay });
    },
  },
  {
    // Moved students' tips are held, except the name tip, once, past the weekly limit (decided 2026-11-06). Someone who
    // already set a name never gets it, and a quiet list never carries it.
    name: "a moved student gets the name tip once, on a list with items; never after setting a name, or on a quiet list",
    async run() {
      const held = setUp();
      held.fake.sqlite.exec(`UPDATE users SET tipsHeld = 1, lastTipAt = '2026-10-25T12:00:00.000Z'`);
      await held.deliver();
      const again = await buildDigest(held.fake.db, (await findUser(held.fake.db, "student"))!, new Date(NOW.getTime() + 86_400_000), { withTip: true });
      const named = setUp();
      named.fake.sqlite.exec(`UPDATE users SET tipsHeld = 1, featuresUsed = '["name"]'`);
      await named.deliver();
      const quiet = setUp();
      quiet.fake.sqlite.exec(`UPDATE users SET tipsHeld = 1; DELETE FROM events;`);
      await quiet.deliver();
      const ok =
        held.sent[0]?.endsWith(`Tip: want your list to call you something else? Text "call me" and a name.`) && held.list("tipsShown") === "name" && !again.tip &&
        !named.sent[0]?.includes("Tip:") && !quiet.sent[0]?.includes("Tip:") && quiet.list("tipsShown") === "";
      return ok ? undefined : JSON.stringify({ held: held.sent, again: again.tip, named: named.sent, quiet: quiet.sent });
    },
  },
  {
    name: "at most one tip a week, even when a tip's moment comes",
    async run() {
      const tip = async (lastTipAt: string) => {
        const t = setUp();
        t.fake.sqlite.exec(`INSERT INTO events (id, userId, title, dateTime, input, appointment) VALUES ('dentist', 'student', 'Dentist', '2026-10-26T15:00:00.000Z', 'test', 1); UPDATE users SET lastTipAt = '${lastTipAt}';`);
        await t.deliver();
        return t.sent[0]?.includes("Tip:");
      };
      const threeDays = await tip("2026-10-23T12:00:00.000Z");
      const eightDays = await tip("2026-10-18T12:00:00.000Z");
      return !threeDays && eightDays ? undefined : `3 days after a tip: ${threeDays}, 8 days after: ${eightDays}`;
    },
  },
  {
    // Part 2 (2026-11-02): the habit, weekly repeat and list time tips read the last 4 weeks of replies and asks, and
    // use the user's own words. Half a moment (one day, one week, one early ask) is no moment.
    name: "the habit, weekly repeat and list time tips come at their moments, in the user's own words",
    async run() {
      const tip = async (rows: [string, string, string, string][]) => {
        const t = setUp();
        for (const [i, [direction, kind, createdAt, body]] of rows.entries()) {
          t.fake.sqlite
            .prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, actions, createdAt) VALUES (?, 'student', ?, ?, 'Test', ?, ?, ?)")
            .run(`m${i}`, direction, kind, body, kind === "text" ? "readEvents" : null, createdAt);
        }
        await t.deliver();
        return t.sent[0]?.match(/Tip: .*/)?.[0] ?? null;
      };
      const added = (createdAt: string, line: string): [string, string, string, string] => ["out", "reply", createdAt, `Added: ${line}`];
      const ask = (createdAt: string): [string, string, string, string] => ["in", "text", createdAt, "what's coming up"];
      const habit = await tip([added("2026-10-20T15:00:00.000Z", "Tue, Oct 20, 9:00 PM: Vitamins"), added("2026-10-21T15:00:00.000Z", "Wed, Oct 21, 9:00 PM: Vitamins")]);
      const oneDay = await tip([added("2026-10-20T15:00:00.000Z", "Tue, Oct 20, 9:00 PM: Vitamins")]);
      const weekly = await tip([added("2026-10-11T15:00:00.000Z", "Mon, Oct 12, 6:00 PM: Gym"), added("2026-10-18T15:00:00.000Z", "Mon, Oct 19, 6:00 PM: Gym")]);
      const early = await tip([ask("2026-10-24T10:40:00.000Z"), ask("2026-10-25T10:50:00.000Z")]);
      const oneAsk = await tip([ask("2026-10-24T10:40:00.000Z"), ask("2026-10-25T14:00:00.000Z")]);
      const ok =
        habit === 'Tip: Vitamins every day? Text "vitamins every day 9pm" and I\'ll text you each day at that time.' && oneDay === null &&
        weekly === 'Tip: Gym every Mon? Text "gym every mon 6pm" and it stays on your list each week.' &&
        early === 'Tip: checking your list before it comes? Text "send my list at 6am" to get it earlier.' && oneAsk === null;
      return ok ? undefined : JSON.stringify({ habit, oneDay, weekly, early, oneAsk });
    },
  },
  {
    // The greeting, every-other-week, to-do and "what's hidden?" tips are dropped: a new user with no tip's moment gets
    // no tip at all.
    name: "with no tip's moment, a new user's list has no tip at all",
    async run() {
      const t = setUp();
      await t.deliver();
      const ok = !t.sent[0]?.includes("Tip:") && t.lists() === "used , shown ";
      return ok ? undefined : `sent ${JSON.stringify(t.sent)}, ${t.lists()}`;
    },
  },
  {
    // A 7-day list once ended the day before the one asked about (reflect 2026-10-29). Wed Nov 18 is 3 weeks out, past
    // the end of daylight-saving time.
    name: "a question about one day lists only that day, repeats included",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`
        INSERT INTO events (id, userId, title, dateTime, input, repeat) VALUES
          ('class', 'student', 'Reading class', '2026-10-28T20:30:00.000Z', 'test', 'weekly:3'),
          ('meds', 'student', 'Meds', '2026-10-26T22:00:00.000Z', 'test', 'daily');
        INSERT INTO events (id, userId, title, dateTime, input) VALUES
          ('trip', 'student', 'Field trip', '2026-11-18T14:00:00.000Z', 'test'),
          ('before', 'student', 'Day before', '2026-11-17T14:00:00.000Z', 'test');
      `);
      const user = (await findUser(t.fake.db, "student"))!;
      const day = (await buildDigest(t.fake.db, user, NOW, { date: "2026-11-18" })).body;
      const empty = (await buildDigest(t.fake.db, user, NOW, { date: "2026-11-19" })).body;
      const ok = day === "Wed, Nov 18:\n9:00 AM Field trip\n4:30 PM Reading class" && empty === "Nothing on Thu, Nov 19.";
      return ok ? undefined : JSON.stringify({ day, empty });
    },
  },
  {
    // Every other week counts from the saved time, across the end of daylight-saving time (2026-10-29).
    name: "an every-other-week event falls every 2 weeks",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`
        INSERT INTO events (id, userId, title, dateTime, input, repeat, allDay) VALUES ('laundry', 'student', 'Laundry', '2026-10-28T03:59:00.000Z', 'test', 'biweekly:2', 1);
      `);
      const user = (await findUser(t.fake.db, "student"))!;
      const days = await Promise.all(["2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"].map(async (date) => (await buildDigest(t.fake.db, user, NOW, { date })).body));
      const ok = JSON.stringify(days) === JSON.stringify(["Nothing on Tue, Nov 3.", "Tue, Nov 10:\nLaundry", "Nothing on Tue, Nov 17.", "Tue, Nov 24:\nLaundry"]);
      return ok ? undefined : JSON.stringify(days);
    },
  },
  {
    name: "a user who used or saw every feature gets no tip",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`UPDATE users SET featuresUsed = '["done","todo","habit","repeat","biweekly"]', tipsShown = '["remind","schedule","name"]'`);
      await t.deliver();
      return t.sent.length === 1 && !t.sent[0].includes("Tip:") ? undefined : `sent ${JSON.stringify(t.sent)}`;
    },
  },
  {
    // Max items and show class (roadmap step 9, decided 2026-10-30): the daily list stops at the cap, counting dated items
    // then to-dos, says how to see the rest, and can leave classes off. A reply to "what's coming up" shows everything.
    name: "a daily list stops at max items with '+N more', can leave classes off, and a reply still shows everything",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`
        UPDATE users SET maxItems = 2, showClass = 0, tipsShown = '["done","remind","habit","repeat","biweekly","schedule","todo","name"]';
        UPDATE events SET course = 'BSC1010' WHERE id = 'quiz';
        INSERT INTO events (id, userId, title, dateTime, input) VALUES
          ('lab', 'student', 'Chem lab', '2026-10-28T13:00:00.000Z', 'test'),
          ('paper', 'student', 'Paper', '2026-10-29T13:00:00.000Z', 'test');
        INSERT INTO events (id, userId, title, input) VALUES ('chores', 'student', 'Do chores', 'test');
      `);
      await t.deliver();
      const user = (await findUser(t.fake.db, "student"))!;
      const reply = (await buildDigest(t.fake.db, user, NOW)).body;
      // Never chose: the default in code (6). 0: no limit.
      const items = (count: number) =>
        Array.from({ length: count }, (_, i) => `('e${i}', 'student', 'Item ${i}', '2026-10-28T1${i}:00:00.000Z', 'test')`).join(", ");
      const unset = setUp();
      unset.fake.sqlite.exec(`INSERT INTO events (id, userId, title, dateTime, input) VALUES ${items(6)}`);
      await unset.deliver();
      const none = setUp();
      none.fake.sqlite.exec(`UPDATE users SET maxItems = 0; INSERT INTO events (id, userId, title, dateTime, input) VALUES ${items(6)}`);
      await none.deliver();
      const ok =
        t.sent[0] === `Good morning, here's your next 7 days:\n\n[Tomorrow] Tue, Oct 27, 9:00 AM\nBio quiz\n\nWed, Oct 28, 9:00 AM\nChem lab\n\n+2 more. Reply MORE to see them.` &&
        reply.includes("Bio quiz (BSC1010)") && reply.includes("Paper") && reply.includes("Do chores") && !reply.includes("more.") &&
        unset.sent[0]?.includes("+1 more.") && !none.sent[0]?.includes("more.") && none.sent[0]?.includes("Item 5");
      return ok ? undefined : `sent ${JSON.stringify([t.sent, unset.sent, none.sent])}, reply ${JSON.stringify(reply)}`;
    },
  },
  {
    // Lists open like legacy's, with the user's greeting and name (roadmap step 9, decided 2026-10-29 and 2026-10-30).
    name: "a list opens with the user's greeting and name, and someone with a name never gets the name tip",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`UPDATE users SET greeting = 'Yo', name = 'Sam', featuresUsed = '["done","todo","habit","repeat","biweekly"]', tipsShown = '["remind","schedule"]'`);
      await t.deliver();
      // With no greeting picked, it goes by the send time (decided 2026-10-30).
      const evening = setUp();
      evening.fake.sqlite.exec(`UPDATE users SET sendTime = '18:00'`);
      await evening.deliver();
      const ok =
        t.sent.length === 1 && t.sent[0].startsWith("Yo Sam, here's your next 7 days:\n\n[Tomorrow] Tue, Oct 27, 9:00 AM\nBio quiz") && !t.sent[0].includes("Tip:") &&
        evening.sent[0]?.startsWith("Good evening, here's your next 7 days:");
      return ok ? undefined : `sent ${JSON.stringify([t.sent, evening.sent])}`;
    },
  },
  {
    // Like legacy's plannerEmpty (decided 2026-10-29): 2,512 of 2,841 partner-school students get nothing today, and must not start
    // getting a daily "all clear".
    // "All clear" is only for someone already served (Mr. Levine, 2026-11-20): with nothing to list and no list with
    // items ever, no text at all, so a student who never finished connecting Canvas isn't told nothing is due.
    name: "an empty list goes out once with no tip, then not again until a real list has gone out; never before a first real list",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec("DELETE FROM events");
      const days = [await deliverOn(t, 0), await deliverOn(t, 1)];
      t.fake.sqlite.exec("INSERT INTO events (id, userId, title, dateTime, input) VALUES ('lab', 'student', 'Chem lab', '2026-10-30T13:00:00.000Z', 'test')");
      days.push(await deliverOn(t, 2));
      t.fake.sqlite.exec("UPDATE messages SET status = 'sent' WHERE kind = 'digest'; DELETE FROM events");
      days.push(await deliverOn(t, 3), await deliverOn(t, 4));
      const clear = "Good morning, all clear: nothing in the next 7 days. I'll text you when something comes up.";
      const ok = JSON.stringify(days.map((sent) => sent.length)) === "[0,0,1,1,0]" && days[2][0].includes("Chem lab") && days[3][0] === clear;
      return ok ? undefined : JSON.stringify(days);
    },
  },
  {
    // Active right now (Mr. Levine, 2026-11-20): any sign of use since the last empty list means the next empty day gets
    // "All clear" again; a day with a habit text isn't empty; a stopped number is never active.
    name: "All clear goes only to someone active right now: never after a setting alone, again after any sign of use, never on a habit day or to a stopped number",
    async run() {
      const t = setUp();
      const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
      const used = async (id: string, actions = "updateEvent") => {
        await tick();
        t.fake.sqlite.exec(`INSERT INTO messages (id, userId, direction, kind, channel, actions, createdAt) VALUES ('${id}', 'student', 'in', 'text', 'Test', '${actions}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`);
        await tick();
      };
      t.fake.sqlite.exec("DELETE FROM events");
      // A setting alone isn't use: it doesn't mean they can receive a list (Mr. Levine, 2026-11-22).
      await used("s", "updateUser");
      const days = [await deliverOn(t, 0)];
      await used("a");
      days.push(await deliverOn(t, 1), await deliverOn(t, 2));
      await used("b");
      days.push(await deliverOn(t, 3));
      await used("c");
      t.fake.sqlite.exec("INSERT INTO events (id, userId, title, dateTime, input, repeat) VALUES ('meds', 'student', 'Meds', '2026-10-30T23:00:00.000Z', 'test', 'daily')");
      days.push(await deliverOn(t, 4));
      t.fake.sqlite.exec("DELETE FROM events; UPDATE contacts SET stoppedAt = '2026-10-30T00:00:00.000Z'");
      days.push(await deliverOn(t, 5));
      const ok = JSON.stringify(days.map((sent) => sent.length)) === "[0,1,0,1,0,0]" && days[3][0].includes("all clear");
      return ok ? undefined : JSON.stringify(days);
    },
  },
  {
    name: "nothing in the look-ahead but something later: names it once, and again only when the next thing changes",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec("UPDATE events SET title = 'Final exam', dateTime = '2026-11-20T14:00:00.000Z'");
      const days = [await deliverOn(t, 0), await deliverOn(t, 1)];
      t.fake.sqlite.exec("INSERT INTO events (id, userId, title, dateTime, input) VALUES ('paper', 'student', 'Paper due', '2026-11-12T14:00:00.000Z', 'test')");
      days.push(await deliverOn(t, 2));
      const reply = (await buildDigest(t.fake.db, (await findUser(t.fake.db, "student"))!, NOW)).body;
      const ok = JSON.stringify(days.map((sent) => sent.length)) === "[1,0,1]" &&
        days[0][0] === "Good morning, nothing in the next 7 days. Next up: Fri, Nov 20, 9:00 AM: Final exam. I'll text you when it gets closer or something new comes up." &&
        days[2][0].includes("Next up: Thu, Nov 12, 9:00 AM: Paper due.") && reply === "Nothing in the next 7 days. Next up: Thu, Nov 12, 9:00 AM: Paper due.";
      return ok ? undefined : `${JSON.stringify(days)} / ${reply}`;
    },
  },
  {
    name: "existing users: the migration finds the features they already used",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`
        INSERT INTO messages (id, userId, direction, kind, channel, body) VALUES
          ('a', 'student', 'out', 'reply', 'Test', 'Added: Fri, Oct 30, 9:00 AM: Essay' || char(10) || 'Nice, Bio quiz done!'),
          ('b', 'student', 'out', 'reply', 'Test', 'Settings updated: daily text at 7:00 AM'),
          ('c', 'student', 'out', 'reply', 'Test', 'Settings updated: time zone America/Chicago');
        INSERT INTO events (id, userId, title, dateTime, input, repeat) VALUES ('meds', 'student', 'Meds', '2026-10-26T22:00:00.000Z', 'test', 'daily');
      `);
      t.fake.sqlite.exec(backfill);
      return t.lists() === "used done,habit,schedule, shown " ? undefined : t.lists();
    },
  },
  {
    // Numbered lists (decided 2026-11-01): a number means that item in the last list the user got, worked out by code.
    name: "a list's numbers are saved, and \"done 2\" clears item 2 whatever event the AI picked",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`INSERT INTO events (id, userId, title, input) VALUES ('chores', 'student', 'Do chores', 'test')`);
      await t.deliver();
      const saved = (t.fake.sqlite.prepare("SELECT listIds FROM users").get() as { listIds: string }).listIds;
      let seen = "";
      // The AI reads the title in place of the number, and here points at the wrong event anyway.
      const interpreter: Interpreter = { name: "scripted", interpret: async (text) => ((seen = text), { actions: [{ type: "updateEvent", eventId: "quiz", done: true }] }) };
      const replies: string[] = [];
      const output: Output = { name: "Test", send: async (_address, body) => (replies.push(body), { id: "reply" }) };
      await handleIncoming({ input: "Test", from: "+15550000000", body: "done 2" }, { db: t.fake.db, interpreter, output });
      const left = (t.fake.sqlite.prepare("SELECT id FROM events ORDER BY id").all() as { id: string }[]).map((row) => row.id).join(",");
      const ok = t.sent[0]?.includes("9:00 AM\nBio quiz") && t.sent[0]?.includes("To do:\n- Do chores") && saved === '["quiz","chores"]' && seen === 'done "Do chores"' && left === "quiz" && replies[0] === "Nice, Do chores done!";
      return ok ? undefined : `sent ${JSON.stringify(t.sent)}, saved ${saved}, AI saw ${JSON.stringify(seen)}, left ${left}, replies ${JSON.stringify(replies)}`;
    },
  },
  {
    // Reflect 2026-11-17: "remind me ... at 11:30" for a quiz due at 1:30 went out at 12:30, an hour early.
    name: "a Canvas item's reminder is an hour early with no time named, and a reminder time they name is used as named",
    async run() {
      const t = setUp();
      const hour = 3_600_000;
      const due = new Date(Math.ceil(Date.now() / hour) * hour + 3 * hour); // on the hour, 3 to 4 hours ahead
      t.fake.sqlite.exec(`
        INSERT INTO events (id, userId, title, dateTime, input, externalId, course) VALUES ('cquiz', 'student', 'Module prep quiz', '${due.toISOString()}', 'canvas', 'quiz:1', 'BSC 1005');
        INSERT INTO events (id, userId, title, dateTime, input) VALUES ('essay', 'student', 'Essay', '${due.toISOString()}', 'test');
      `);
      await t.deliver();
      const named = new Date(due.getTime() - 2 * hour);
      const script: Action[][] = [
        [{ type: "updateEvent", eventId: "cquiz", remind: "early" }],
        [{ type: "updateEvent", eventId: "essay", remind: { at: toLocal(named, "America/New_York").toISOString().slice(0, 16) } }],
        [{ type: "updateEvent", eventId: "essay", remind: { at: "2026-01-01T01:00" } }],
      ];
      const interpreter: Interpreter = { name: "scripted", interpret: async () => ({ actions: script.shift()! }) };
      const replies: string[] = [];
      const output: Output = { name: "Test", send: async (_address, body) => (replies.push(body), { id: `reply-${replies.length}` }) };
      for (const body of ["remind me about the quiz", "remind me to do the essay at 9", "remind me at 1am"]) {
        await handleIncoming({ input: "Test", from: "+15550000000", body }, { db: t.fake.db, interpreter, output });
      }
      const remindAt = (id: string) => (t.fake.sqlite.prepare("SELECT remindAt FROM events WHERE id = ?").get(id) as { remindAt: string | null }).remindAt;
      const ok =
        remindAt("cquiz") === new Date(due.getTime() - hour).toISOString() && / an hour before:/.test(replies[0] ?? "") &&
        // "at 9:00 PM", or with its day ("Tue, Nov 17, 10:00 PM") when the event falls after midnight, as it does late at night.
        remindAt("essay") === named.toISOString() && /^I'll text you (at |\w{3}, \w{3} \d+, )\d+:\d\d [AP]M: /.test(replies[1] ?? "") &&
        replies[2] === "That time has already passed, so no reminder.";
      return ok ? undefined : JSON.stringify({ quiz: remindAt("cquiz"), essay: remindAt("essay"), due, named, replies });
    },
  },
  {
    // "Delete this reminder" right after a list means its item, and a correction a day later still follows up (#748).
    name: "the AI sees the list just sent, and a correction's previous text from hours before",
    async run() {
      const t = setUp();
      const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
      t.fake.sqlite.exec(`
        INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES ('t1', 'student', 'in', 'text', 'Test', 'study group fri', 'handled', '${ago(17 * 3_600_000)}');
        INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt, replyTo) VALUES ('r1', 'student', 'out', 'reply', 'Test', 'Added: Fri: Study group', 'sent', '${ago(17 * 3_600_000)}', 't1');
        INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES ('d1', 'student', 'out', 'digest', 'Test', 'Good morning: Study group', 'sent', '${ago(5 * 60_000)}');
      `);
      const seen: InterpreterContext[] = [];
      const interpreter: Interpreter = { name: "scripted", interpret: async (_text, context) => (seen.push(context), { actions: [], chitChat: true }) };
      const output: Output = { name: "Test", send: async () => ({ id: "reply" }) };
      for (const body of ["delete this reminder", "Correction sat 1pm"]) {
        await handleIncoming({ input: "Test", from: "+15550000000", body }, { db: t.fake.db, interpreter, output });
      }
      const ok =
        seen[0]?.lastSent === "Good morning: Study group" && seen[0]?.previous === undefined &&
        seen[1]?.previous?.reply === "Added: Fri: Study group";
      return ok ? undefined : JSON.stringify(seen.map(({ previous, lastSent }) => ({ previous, lastSent })));
    },
  },
  {
    // Shaped like Bandwidth's messaging callbacks: delivery reports come to the same address as incoming texts.
    name: "Bandwidth's delivery reports are read as deliveries, and never as incoming texts",
    async run() {
      const message = { id: "m1", from: "+18005550100", to: ["+15550000000"], text: "", segmentCount: 2 };
      const payload = [
        { type: "message-delivered", to: "+15550000000", description: "ok", message },
        { type: "message-failed", to: "+15550000001", errorCode: 4432, description: "rejected-forbidden-country", message },
        { type: "message-received", to: "+18005550100", message: { ...message, from: "+15550000002", text: "hi" } },
      ];
      const deliveries = JSON.stringify(parseBandwidthDeliveries(payload));
      const texts = parseBandwidthCallbacks(payload).map((text) => text.from).join();
      // Both carry the text's ID and segment count (the admin park's cost, 2026-11-12).
      const ok = deliveries === JSON.stringify([
        { output: "Bandwidth", address: "+15550000000", delivered: true, messageId: "m1", segments: 2 },
        { output: "Bandwidth", address: "+15550000001", delivered: false, error: "4432 rejected-forbidden-country", messageId: "m1", segments: 2 },
      ]) && texts === "+15550000002";
      return ok ? undefined : `deliveries ${deliveries}, texts ${texts}`;
    },
  },
  {
    // A refused text keeps the carrier's reason, so the win-back invites can watch for blocks (2026-11-04).
    name: "a delivery report saves why its text was refused on that text",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`INSERT INTO messages (id, userId, direction, kind, channel, body, status, messageId) VALUES ('out1', 'student', 'out', 'invite', 'Test', 'x', 'sent', 'bw-1'), ('out2', 'student', 'out', 'digest', 'Test', 'y', 'sent', 'bw-2')`);
      await recordDelivery(t.fake.db, { output: "Test", address: "+15550000000", delivered: false, error: "4770 destination-spam-detected", messageId: "bw-1" });
      await recordDelivery(t.fake.db, { output: "Test", address: "+15550000000", delivered: true, messageId: "bw-2", segments: 3 });
      const rows = t.fake.sqlite.prepare("SELECT id, deliveryError, failedAt, segments FROM messages WHERE id IN ('out1', 'out2') ORDER BY id").all() as { id: string; deliveryError: string | null; failedAt: string | null; segments: number | null }[];
      // A delivered text keeps no error but saves its segment count; a refused one saves when the report came.
      const ok = rows[0].deliveryError === "4770 destination-spam-detected" && !!rows[0].failedAt && rows[1].deliveryError === null && rows[1].segments === 3;
      return ok ? undefined : JSON.stringify(rows);
    },
  },
  {
    // A number refused 3 times in a row gets no more texts (decided 2026-11-02); one that gets through starts the count
    // over, and so does a text from the number.
    name: "3 refusals in a row stop a number, its next list is skipped with why, and a text from it starts it over",
    async run() {
      const t = setUp();
      const report = (delivered: boolean) => recordDelivery(t.fake.db, { output: "Test", address: "+15550000000", delivered, ...(!delivered && { error: "4432 rejected-forbidden-country" }) });
      await report(false);
      await report(false);
      await report(true);
      await report(false);
      await report(false);
      const stillOn = (t.fake.sqlite.prepare("SELECT stoppedAt FROM contacts").get() as { stoppedAt: string | null }).stoppedAt;
      await report(false);
      await t.deliver();
      const skipped = t.fake.sqlite.prepare("SELECT status, error FROM messages WHERE kind = 'digest'").get() as { status: string; error: string };
      const interpreter: Interpreter = { name: "none", interpret: async () => ({ actions: [], chitChat: true }) };
      const output: Output = { name: "Test", send: async () => ({ id: "reply" }) };
      await handleIncoming({ input: "Test", from: "+15550000000", body: "ok" }, { db: t.fake.db, interpreter, output });
      const after = t.fake.sqlite.prepare("SELECT refusedInRow, stoppedAt FROM contacts").get() as { refusedInRow: number; stoppedAt: string | null };
      const ok = stillOn === null && t.sent.length === 0 && skipped?.status === "failed" && skipped.error.includes("refused 3 times in a row: 4432") &&
        t.nextSendAt() > DUE_AT && after.refusedInRow === 0 && after.stoppedAt === null;
      return ok ? undefined : `stopped early ${stillOn}, sent ${t.sent.length}, digest ${JSON.stringify(skipped)}, after ${JSON.stringify(after)}`;
    },
  },
  {
    name: "numbers count only after a word like done, remind or delete, and never as a time, date or amount",
    async run() {
      const titles = new Map([["a", "Essay"], ["b", "Quiz"], ["c", "Dentist"]]);
      const ids = ["a", "b", "c"];
      const checks: [string, string, string[]][] = [
        ["done 1", 'done "Essay"', ["a"]],
        ["Remind me 3", 'Remind me "Dentist"', ["c"]],
        ["remind me about #2", 'remind me about "Quiz"', ["b"]],
        ["delete 1 and 3", 'delete "Essay" and "Dentist"', ["a", "c"]],
        ["done with 1, 2", 'done with "Essay", "Quiz"', ["a", "b"]],
        ["2 is done", '"Quiz" is done', ["b"]],
        ["move 3 to 4pm", 'move "Dentist" to 4pm', ["c"]],
        ["remind me at 5", "remind me at 5", []],
        ["remind me 2 days before the dentist", "remind me 2 days before the dentist", []],
        ["delete 2pm meeting", "delete 2pm meeting", []],
        ["cancel 3:30 call", "cancel 3:30 call", []],
        ["done 7", "done 7", []],
        ["finished the 3rd chapter", "finished the 3rd chapter", []],
        ["dentist 3", "dentist 3", []],
      ];
      const wrong = checks.filter(([text, swapped, named]) => {
        const read = readNumbers(text, ids, titles);
        return read.text !== swapped || JSON.stringify(read.ids) !== JSON.stringify(named);
      });
      return wrong.length ? `wrong: ${wrong.map(([text]) => `${text} -> ${JSON.stringify(readNumbers(text, ids, titles))}`).join("; ")}` : undefined;
    },
  },
  {
    // The win-back invite on its own (2026-11-03): one a minute, 10 AM to 8 PM Eastern (2026-11-04), never twice, never
    // to someone who opted out or texted, or whose Canvas login still works (2026-11-04). It stops for good on 3 carrier
    // blocks or over 20% of invites refused, never on STOPs (Mr. Levine, 2026-11-04).
    name: "win-back invites go one a minute in the window, never twice or to the wrong people, and stop on carrier blocks, not STOPs",
    async run() {
      const fake = fakeD1();
      const student = (id: string, extra = "") =>
        `INSERT INTO users (id, quietKey, optedOut) VALUES ('${id}', 'clear', ${extra === "out" ? 1 : 0});
         INSERT INTO contacts (userId, output, address) VALUES ('${id}', 'Bandwidth', '+1555000${id.padStart(4, "0")}');
         INSERT INTO connections (userId, input, domain, accessToken, brokenAt) VALUES ('${id}', 'canvas', '${extra === "ucf" ? "webcourses.ucf.edu" : "rvsu.instructure.com"}', 'x', ${extra === "working" ? "NULL" : "'2026-11-02T14:10:13.546Z'"});
         ${extra === "texted" ? `INSERT INTO messages (id, userId, direction, kind, channel, body) VALUES ('t${id}', '${id}', 'in', 'text', 'Bandwidth', 'hi');` : ""}`;
      fake.sqlite.exec(student("1") + student("2") + student("3", "out") + student("4", "texted") + student("5", "ucf") + student("6", "working"));
      const at = (time: string) => new Date(`2026-11-04T${time}.000Z`); // EST: 15:00Z is 10 AM
      const invited = () => (fake.sqlite.prepare("SELECT userId FROM messages WHERE kind = 'invite' ORDER BY createdAt").all() as { userId: string }[]).map((row) => row.userId).join(",");
      const sent = () => fake.sqlite.exec("UPDATE messages SET status = 'sent' WHERE kind = 'invite'");
      await sendWinbackInvite(fake.db, at("14:58:00")); // 9:58 AM: too early
      const early = invited();
      await sendWinbackInvite(fake.db, at("15:00:00"));
      await sendWinbackInvite(fake.db, at("15:00:30")); // still queued
      sent();
      await sendWinbackInvite(fake.db, at("15:00:40")); // sent, but not a minute yet
      const one = invited();
      await sendWinbackInvite(fake.db, at("15:01:00"));
      sent();
      await sendWinbackInvite(fake.db, at("15:02:00")); // nobody left: 3 opted out, 4 texted, 5 isn't at our partner school, 6's login works
      const two = invited();
      await sendWinbackInvite(fake.db, at("01:30:00")); // 8:30 PM: too late
      // 40 invites sent, then: 20 STOPs (keeps going), 3 spam blocks of any text (stops), or 9 refused (over 20%: stops).
      const after = async (setUp: (i: number) => string) => {
        const many = fakeD1();
        many.sqlite.exec(student("9"));
        for (let i = 0; i < 40; i++) {
          many.sqlite.exec(`INSERT INTO users (id) VALUES ('s${i}'); INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES ('i${i}', 's${i}', 'out', 'invite', 'Bandwidth', 'x', 'sent', '2026-11-04T15:00:00.000Z');`);
          many.sqlite.exec(setUp(i));
        }
        await sendWinbackInvite(many.db, at("17:00:00"));
        return (many.sqlite.prepare("SELECT COUNT(*) AS n FROM messages WHERE userId = '9'").get() as { n: number }).n;
      };
      const stops = await after((i) => (i < 20 ? `INSERT INTO messages (id, userId, direction, kind, channel, body, actions, createdAt) VALUES ('stop${i}', 's${i}', 'in', 'text', 'Bandwidth', 'STOP', 'stop', '2026-11-04T15:30:00.000Z')` : ""));
      const blocks = await after((i) => (i < 3 ? `INSERT INTO messages (id, userId, direction, kind, channel, body, status, deliveryError, createdAt) VALUES ('d${i}', 's${i}', 'out', 'digest', 'Bandwidth', 'x', 'sent', '4770 destination-spam-detected', '2026-11-04T10:00:00.000Z')` : ""));
      const refused = await after((i) => (i < 9 ? `UPDATE messages SET deliveryError = '4720 invalid-destination-address' WHERE id = 'i${i}'` : ""));
      const ok = early === "" && one === "1" && two === "1,2" && invited() === "1,2" && stops === 1 && blocks === 0 && refused === 0;
      return ok ? undefined : JSON.stringify({ early, one, two, after: invited(), stops, blocks, refused });
    },
  },
  {
    // Only quizzes are marked, as legacy marked every type, unless the title says it; Respondus's note is shortened
    // (both decided 2026-11-03).
    name: "a list marks a quiz unless its title says it, and shortens Respondus's LockDown note",
    async run() {
      const t = setUp();
      const row = (id: string, title: string, externalId: string) =>
        `INSERT INTO events (id, userId, title, dateTime, input, externalId, course) VALUES ('${id}', 'student', '${title}', '2026-10-26T15:00:00.000Z', 'canvas', '${externalId}', 'MAC 1105');`;
      t.fake.sqlite.exec(
        row("a", "Chapter 5", "quiz:1") + row("b", "Essay 2", "assignment:2") + row("c", "Quiz 6", "quiz:3") + row("d", "Week 12 reply", "discussion_topic:4") +
          row("e", "Exam 2 - Requires Respondus LockDown Browser + Webcam", "quiz:5") + row("f", "LO3- Requires Respondus LockDown Browser", "quiz:6"),
      );
      await t.deliver();
      const list = t.sent[0] ?? "";
      const want = ["\nQuiz: Chapter 5 (MAC 1105)", "\nEssay 2 (MAC 1105)", "\nQuiz 6 (MAC 1105)", "\nWeek 12 reply (MAC 1105)", "\nExam 2 (LockDown + webcam) (MAC 1105)", "Quiz: LO3 (LockDown) (MAC 1105)"];
      const ok = want.every((line) => list.includes(line)) && !list.includes("Respondus") && !list.includes("Discussion:");
      return ok ? undefined : `sent ${JSON.stringify(list)}`;
    },
  },
  {
    // A Canvas title that starts with its own class code drops it, since the class shows after it (reflect 2026-11-05).
    name: "a Canvas title loses its own class code at the start, but not another class's or the whole title",
    async run() {
      const t = setUp();
      const row = (id: string, title: string, course: string) =>
        `INSERT INTO events (id, userId, title, dateTime, input, externalId, course) VALUES ('${id}', 'student', '${title}', '2026-10-26T15:00:00.000Z', 'canvas', 'calendar_event:${id}', '${course}');`;
      t.fake.sqlite.exec(
        row("a", "BSC 1007C - CRN 12346 - Introduction to Biology", "BSC 1007C") + row("b", "QMB3302 CRN12347 Class Meeting", "QMB 3302") +
          row("c", "ISM 6217 Data Management", "ISM 6217") + row("d", "BSC 1010C Lab", "BSC 1010") + row("e", "MAC 1105", "MAC 1105") +
          row("f", "Exam 2 - MAC 1105", "MAC 1105"),
      );
      await t.deliver();
      const list = t.sent[0] ?? "";
      const want = ["\nIntroduction to Biology (BSC 1007C)", "\nClass Meeting (QMB 3302)", "\nData Management (ISM 6217)", "\nBSC 1010C Lab (BSC 1010)", "\nMAC 1105 (MAC 1105)", "\nExam 2 - MAC 1105 (MAC 1105)"];
      const ok = want.every((line) => list.includes(line)) && !list.includes("CRN");
      return ok ? undefined : `sent ${JSON.stringify(list)}`;
    },
  },
  {
    // Short class labels are our partner school's only (decided 2026-11-03), and two of a student's courses with items ahead that would
    // look alike keep their full codes; an old term's copy with nothing ahead doesn't count (2026-11-04). Hide replies
    // show the same label.
    name: "RVSU classes show their short label, other schools and listed look-alikes keep the full code",
    async run() {
      const course = (id: number, code: string) => ({ id, code, name: code });
      const rvsu = withLabels(
        "rvsu.instructure.com",
        [
          course(1, "MAC 1105 - CRN 12348 - MWF - 202608"),
          course(2, "BSC 1010 - CRN 80001 - TR - 202608"),
          course(3, "BSC 1010 - CRN 80002 - W - 202608"),
          course(4, "Academic Support Resources"),
          course(6, "CHM 1045 - CRN 12349 - MWF - 202608"),
          course(7, "CHM 1045 - CRN 10035 - MWF - 202601"), // retaken: last term's copy, nothing ahead
        ],
        new Set([1, 2, 3, 6]),
      ).map(classLabel);
      const other = withLabels("fau.instructure.com", [course(5, "Fall 2026 - BIO 101")], new Set([5])).map(classLabel);
      const want = ["MAC 1105", "BSC 1010 - CRN 80001 - TR - 202608", "BSC 1010 - CRN 80002 - W - 202608", "Academic Support Resources", "CHM 1045", "CHM 1045"];
      const ok = JSON.stringify(rvsu) === JSON.stringify(want) && other[0] === "Fall 2026 - BIO 101";
      return ok ? undefined : `rvsu ${JSON.stringify(rvsu)}, other ${JSON.stringify(other)}`;
    },
  },
  {
    // The exam heads-up (decided 2026-11-04): every exam in the next 7 days in one line, soonest first, 3 named at most;
    // exam, midterm or test as a whole word, never a review; Canvas items by class, texted ones by title.
    name: "the exam heads-up names each exam ahead, skips reviews, and handles several on one day",
    async run() {
      const at = (day: number, title: string, course: string | null = null) =>
        ({ id: title, userId: "student", title, dateTime: new Date(NOW.getTime() + day * 86_400_000).toISOString(), course, done: false, allDay: true }) as unknown as StoredEvent;
      const tz = "America/New_York";
      const many = examHeadsUp(
        [
          at(0, "Exam 3", "MAC 1105"),
          at(0, "Exam 3 (LockDown + webcam)", "MAC 1105"), // the same exam twice: named once
          at(1, "Midterm", "BSC 1010"),
          at(2, "Exam 2 Review", "CHM 1045"), // not the exam
          at(2, "Pretest", "CHM 1045"), // "test" only as a whole word
          at(3, "Chem final exam"),
          at(4, "Unit 3 Test", "STA 2023"),
          at(9, "Exam 4", "PSY 2012"), // past 7 days
        ],
        NOW,
        tz,
        true,
      );
      const one = examHeadsUp([at(5, "Exam 2", "BSC 1010"), at(1, "Essay 2", "ENC 1101")], NOW, tz, true);
      const two = examHeadsUp([at(1, "Exam 2", "BSC 1010"), at(3, "Final Exam", "MAC 1105")], NOW, tz, true);
      const sameDay = examHeadsUp([at(0, "Exam 2", "BSC 1010"), at(0, "Midterm", "MAC 1105")], NOW, tz, true);
      const noClass = examHeadsUp([at(0, "Exam 3", "MAC 1105")], NOW, tz, false);
      const want = {
        many: "Good luck on MAC 1105 today! Next: BSC 1010 tomorrow, Chem final exam in 3 days. +1 more.",
        one: "Exam in 5 days: BSC 1010.",
        two: "Exams: BSC 1010 tomorrow, MAC 1105 in 3 days.",
        sameDay: "Good luck on BSC 1010 and MAC 1105 today!",
        noClass: "Good luck on Exam 3 today!",
        none: undefined,
      };
      const got = { many, one, two, sameDay, noClass, none: examHeadsUp([at(1, "Essay 2", "ENC 1101")], NOW, tz, true) };
      // Shapes of real partner-school titles (2026-11-04).
      const titles: [string, boolean][] = [
        ["Final Examination", true],
        ["Chapter 5 Test", true],
        ["MIDTERM 3 (CH 11, 12)", true],
        ["Test Your Knowledge Quiz-M14", false],
        ["Test Your Lockdown Browser", false],
        ["Unit 3 Pre-Test", false],
        ["Course Post-test", false],
        ["Midterm Survey of Instruction", false],
        ["Extra Credit for Civics Test", false],
        ["Tests for Goodness of Fit", false],
        ["Practical Exam 3 Report", false],
        ["Hypothesis Testing for the Mean", false],
      ];
      const wrong = titles.filter(([title, exam]) => isExam(title) !== exam).map(([title]) => title);
      if (wrong.length) return `misread: ${wrong.join("; ")}`;
      return JSON.stringify(got) === JSON.stringify(want) ? undefined : JSON.stringify(got);
    },
  },
  {
    // On the daily list it sits under the opener, even for an exam the cap or the look-ahead leaves off; a reply to
    // "what's coming up" has none.
    name: "the daily list opens with the exam heads-up, even past the cap and the look-ahead; a reply doesn't",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`
        UPDATE users SET maxItems = 1, lookAheadDays = 3;
        INSERT INTO events (id, userId, title, dateTime, input, course) VALUES ('exam', 'student', 'Exam 2', '2026-10-27T14:00:00.000Z', 'canvas', 'BSC 1010');
        INSERT INTO events (id, userId, title, dateTime, input, course) VALUES ('final', 'student', 'Final Exam', '2026-10-31T14:00:00.000Z', 'canvas', 'MAC 1105');
      `);
      await t.deliver();
      const reply = (await buildDigest(t.fake.db, (await findUser(t.fake.db, "student"))!, NOW)).body;
      const lines = (t.sent[0] ?? "").split("\n");
      const ok = lines[1] === "Exams: BSC 1010 tomorrow, MAC 1105 in 5 days." && !reply.includes("Exams:") && t.sent[0].includes("+1 more");
      return ok ? undefined : `${JSON.stringify(t.sent[0])}; reply ${JSON.stringify(reply)}`;
    },
  },
  {
    // Rolled as soon as its reminder went out, a weekly event landed on the same time with its reminder unsent, and
    // texted every minute (2026-11-04). A daily one reminded early has to move on too, though the sender doesn't move it.
    name: "repeats reminded early text once, then move to their next time with their reminder, and habits still roll at their time",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`
        INSERT INTO events (id, userId, title, dateTime, input, repeat, remindAt)
        VALUES ('tennis', 'student', 'Tennis', '2026-10-28T23:00:00.000Z', 'test', 'weekly:3', '2026-10-28T22:00:00.000Z'),
          ('meds', 'student', 'Meds', '2026-10-28T22:30:00.000Z', 'test', 'daily', '2026-10-28T22:20:00.000Z'),
          ('vitamins', 'student', 'Vitamins', '2026-10-28T22:40:00.000Z', 'test', 'daily', '2026-10-28T22:40:00.000Z');
      `);
      const outputs = { Test: { name: "Test", send: async (_address: string, body: string) => (t.sent.push(body), { id: "r" }) } };
      for (let minute = 0; minute <= 62; minute++) {
        const now = new Date(Date.parse("2026-10-28T22:00:30.000Z") + minute * 60_000);
        await sendDueReminders({ db: t.fake.db, outputs, now });
        await rollPastRepeats(t.fake.db, now);
      }
      const events = t.fake.sqlite.prepare("SELECT id, dateTime, remindAt, remindedAt FROM events WHERE repeat IS NOT NULL ORDER BY id").all();
      const want = [
        { id: "meds", dateTime: "2026-10-29T22:30:00.000Z", remindAt: "2026-10-29T22:20:00.000Z", remindedAt: null },
        { id: "tennis", dateTime: "2026-11-05T00:00:00.000Z", remindAt: "2026-11-04T23:00:00.000Z", remindedAt: null },
        { id: "vitamins", dateTime: "2026-10-29T22:40:00.000Z", remindAt: "2026-10-29T22:40:00.000Z", remindedAt: null },
      ];
      const texts = ["Reminder: Tennis at 7:00 PM", "Reminder: Meds at 6:30 PM", "Reminder: Vitamins at 6:40 PM"];
      const ok = JSON.stringify(t.sent) === JSON.stringify(texts) && JSON.stringify(events) === JSON.stringify(want);
      return ok ? undefined : `sent ${JSON.stringify(t.sent)}, events ${JSON.stringify(events)}`;
    },
  },
  {
    // Asked for by Mr. Levine, to clock in (#1163).
    name: "a reminder on five weekdays texts once each workday at its time, and not on the weekend",
    async run() {
      const t = setUp();
      t.fake.sqlite.exec(`
        INSERT INTO events (id, userId, title, dateTime, input, repeat, remindAt)
        VALUES ('clock', 'student', 'Clock in', '2026-11-02T12:15:00.000Z', 'test', 'weekly:1,2,3,4,5', '2026-11-02T12:15:00.000Z');
      `);
      const at: string[] = [];
      const outputs = { Test: { name: "Test", send: async (_address: string, body: string) => (t.sent.push(body), at.push(now.toISOString().slice(0, 16)), { id: "r" }) } };
      let now = new Date("2026-11-02T05:00:00.000Z");
      // Every 5 minutes from Monday to the Tuesday after.
      for (; now < new Date("2026-11-10T05:00:00.000Z"); now = new Date(now.getTime() + 5 * 60_000)) {
        await sendDueReminders({ db: t.fake.db, outputs, now });
        await rollPastRepeats(t.fake.db, now);
      }
      const days = ["02", "03", "04", "05", "06", "09"].map((day) => `2026-11-${day}T12:15`);
      const ok = JSON.stringify(at) === JSON.stringify(days) && t.sent.every((body) => body === "Reminder: Clock in at 7:15 AM");
      return ok ? undefined : `sent ${JSON.stringify(t.sent)} at ${JSON.stringify(at)}`;
    },
  },
  {
    // An auto-responder answering every reply would keep a loop going forever (2026-11-04).
    name: "past 20 replies an hour, texts get no reply and no AI, but STOP is still answered",
    async run() {
      const t = setUp();
      let read = 0;
      const interpreter: Interpreter = { name: "scripted", interpret: async () => (read++, { actions: [] }) };
      const replies: string[] = [];
      const output: Output = { name: "Test", send: async (_address, body) => (replies.push(body), { id: "reply" }) };
      for (let i = 0; i < 30; i++) {
        await handleIncoming({ input: "Test", from: "+15550000000", body: "I'm away right now" }, { db: t.fake.db, interpreter, output });
      }
      await handleIncoming({ input: "Test", from: "+15550000000", body: "STOP" }, { db: t.fake.db, interpreter, output });
      const capped = (t.fake.sqlite.prepare("SELECT COUNT(*) AS n FROM messages WHERE actions = 'replyCap'").get() as { n: number }).n;
      const answered = t.fake.sqlite.prepare("SELECT text.actions FROM messages reply JOIN messages text ON text.id = reply.replyTo ORDER BY reply.rowid DESC").get();
      const ok = replies.length === 21 && read === 20 && capped === 10 && JSON.stringify(answered) === '{"actions":"stop"}';
      return ok ? undefined : `replies ${replies.length}, AI read ${read}, capped ${capped}, last ${JSON.stringify(replies.at(-1))}`;
    },
  },
  {
    // 17 of 39 students picked our partner school and never came back from its login (2026-11-04).
    name: "an unfinished Canvas login gets one follow-up an hour later, in the day, unless they connected, asked again or texted",
    async run() {
      const { sqlite, db } = fakeD1();
      const noon = new Date("2026-11-04T17:00:00.000Z"); // 12:00 PM in New York
      const ago = (minutes: number) => new Date(noon.getTime() - minutes * 60_000).toISOString();
      // Each student: [id, minutes since their link, school picked, extra]
      const students: [string, number, boolean, string?][] = [
        ["due", 90, true],
        ["tooSoon", 30, true],
        ["noSchool", 90, false],
        ["connected", 90, true, "connected"],
        ["texted", 90, true, "texted"],
        ["askedAgain", 180, true, "askedAgain"],
        ["optedOut", 90, true, "optedOut"],
        ["asleep", 90, true, "Pacific/Honolulu"],
        ["tooOld", 25 * 60, true],
      ];
      for (const [id, minutes, picked, extra] of students) {
        sqlite.exec(`
          INSERT INTO users (id, optedOut, timeZone) VALUES ('${id}', ${extra === "optedOut" ? 1 : 0}, ${extra?.includes("/") ? `'${extra}'` : "NULL"});
          INSERT INTO contacts (userId, output, address) VALUES ('${id}', 'Bandwidth', '+1555${id}');
          INSERT INTO links (tokenHash, userId, purpose, domain, expiresAt, createdAt)
            VALUES ('${id}1', '${id}', 'canvas', ${picked ? "'rvsu.instructure.com'" : "NULL"}, '${ago(minutes - 60)}', '${ago(minutes)}');
        `);
      }
      sqlite.exec(`
        INSERT INTO connections (userId, input, domain, accessToken, brokenAt) VALUES ('connected', 'canvas', 'rvsu.instructure.com', 'x', NULL);
        INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES ('t', 'texted', 'in', 'text', 'Bandwidth', 'did it work', 'received', '${ago(80)}');
        INSERT INTO links (tokenHash, userId, purpose, domain, expiresAt, createdAt) VALUES ('askedAgain2', 'askedAgain', 'canvas', 'rvsu.instructure.com', '${ago(30)}', '${ago(90)}');
      `);
      await queueCanvasNudges(db, noon);
      await queueCanvasNudges(db, new Date(noon.getTime() + 60_000));
      const nudged = (sqlite.prepare("SELECT userId, body, status FROM messages WHERE kind = 'nudge' ORDER BY userId").all() as { userId: string; body: string; status: string }[]);
      const ok = nudged.map((row) => row.userId).join(",") === "askedAgain,due" && nudged.every((row) => row.body === NUDGE && row.status === "queued");
      return ok ? undefined : `nudged ${JSON.stringify(nudged)}`;
    },
  },
  {
    // Every count of active users is a peak (Mr. Levine, 2026-11-20): someone active for part of a day counts that day,
    // and two people whose stretches never overlap count once.
    name: "active users are each span's peak: a stretch inside one day counts, stretches that never overlap count once",
    async run() {
      const { peakActive } = await import("../../src/core/active.ts");
      const s = (userId: string, at: string, act: number) => ({ userId, at: `2026-11-${at}`, act, tag: 0 });
      const signals = [
        s("a", "10T05:00", 1), s("a", "10T20:00", 0), // active only during Nov 10
        s("b", "11T05:00", 1), s("b", "11T09:00", 0), s("c", "11T10:00", 1), // never at once on Nov 11
        s("d", "", 1), // active before the window
      ];
      const peaks = peakActive(signals, [["2026-11-10", "2026-11-11"], ["2026-11-11", "2026-11-12"], ["2026-11-10", "2026-11-12"]]);
      return JSON.stringify(peaks) === "[2,2,2]" ? undefined : JSON.stringify(peaks);
    },
  },
  {
    // 2026-11-20: after our partner school's announcement, 114 links were in the window and the same first 50 were read every minute.
    name: "follow-ups due are never crowded out by 50+ older links already followed up",
    async run() {
      const { sqlite, db } = fakeD1();
      const noon = new Date("2026-11-04T17:00:00.000Z");
      const ago = (minutes: number) => new Date(noon.getTime() - minutes * 60_000).toISOString();
      for (let i = 0; i < 61; i++) {
        const id = `s${String(i).padStart(2, "0")}`;
        sqlite.exec(`
          INSERT INTO users (id) VALUES ('${id}');
          INSERT INTO contacts (userId, output, address) VALUES ('${id}', 'Bandwidth', '+1555${id}');
          INSERT INTO links (tokenHash, userId, purpose, domain, expiresAt, createdAt) VALUES ('${id}', '${id}', 'canvas', 'rvsu.instructure.com', '${ago(100 - i)}', '${ago(200 - i)}');
          ${i < 60 ? `INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES ('n${id}', '${id}', 'out', 'nudge', 'Bandwidth', 'x', 'sent', '${ago(120 - i)}');` : ""}
        `);
      }
      await queueCanvasNudges(db, noon);
      const fresh = sqlite.prepare("SELECT userId FROM messages WHERE kind = 'nudge' AND status = 'queued'").all() as { userId: string }[];
      return fresh.length === 1 && fresh[0].userId === "s60" ? undefined : `queued ${JSON.stringify(fresh)}`;
    },
  },
  {
    // Referral slice 2 (decided 2026-11-09 and 2026-11-10).
    name: "an inviter gets one thank-you when their friend connects Canvas or texts a first event: 9 AM to 9 PM their time, never twice, never when opted out",
    async run() {
      const { sqlite, db } = fakeD1();
      const noon = new Date("2026-11-04T17:00:00.000Z"); // 12:00 PM in New York, 7:00 AM in Honolulu
      // Each inviter: [id, has a partner-school Canvas, extra]; each has one friend, `${id}Friend`.
      const inviters: [string, boolean, string?][] = [
        ["rvsu", true],
        ["other", false],
        ["notYet", true, "friend not connected"],
        ["broken", true, "friend's connection broken"],
        ["optedOut", true, "optedOut"],
        ["asleep", true, "Pacific/Honolulu"],
        ["texter", false, "friend texted"],
        ["rvsuTexter", true, "friend texted"],
        ["chatter", false, "friend chatted"],
      ];
      for (const [id, rvsu, extra] of inviters) {
        sqlite.exec(`
          INSERT INTO users (id, optedOut, timeZone) VALUES ('${id}', ${extra === "optedOut" ? 1 : 0}, ${extra?.includes("/") ? `'${extra}'` : "NULL"});
          INSERT INTO contacts (userId, output, address) VALUES ('${id}', 'Bandwidth', '+1555${id}');
          INSERT INTO users (id, invitedBy) VALUES ('${id}Friend', '${id}');
          ${rvsu ? `INSERT INTO connections (userId, input, domain, accessToken) VALUES ('${id}', 'canvas', 'rvsu.instructure.com', 'x');` : ""}
          ${extra?.startsWith("friend texted") || extra === "friend chatted" ? `INSERT INTO messages (id, userId, direction, kind, channel, status, actions) VALUES ('${id}In', '${id}Friend', 'in', 'text', 'Bandwidth', 'received', '${extra === "friend texted" ? "createEvent,updateUser" : "chitChat"}');` : ""}
          ${extra === "friend not connected" || extra?.startsWith("friend t") || extra === "friend chatted" ? "" : `INSERT INTO connections (userId, input, domain, accessToken, brokenAt) VALUES ('${id}Friend', 'canvas', 'rvsu.instructure.com', 'x', ${extra === "friend's connection broken" ? "'2026-11-04T16:00:00.000Z'" : "NULL"});`}
        `);
      }
      // A user nobody invited, connected, gets nobody thanked.
      sqlite.exec("INSERT INTO users (id) VALUES ('alone'); INSERT INTO connections (userId, input, domain, accessToken) VALUES ('alone', 'canvas', 'rvsu.instructure.com', 'x');");
      await queueInviteThanks(db, noon);
      await queueInviteThanks(db, new Date(noon.getTime() + 60_000));
      const thanked = sqlite.prepare("SELECT userId, body, status FROM messages WHERE kind = 'thanks' ORDER BY userId").all() as { userId: string; body: string; status: string }[];
      const marked = (sqlite.prepare("SELECT id FROM users WHERE thankedAt IS NOT NULL ORDER BY id").all() as { id: string }[]).map((row) => row.id).join(",");
      // The asleep inviter's thank-you waits for their morning.
      await queueInviteThanks(db, new Date("2026-11-04T20:00:00.000Z")); // 10:00 AM in Honolulu
      const morning = sqlite.prepare("SELECT body FROM messages WHERE kind = 'thanks' AND userId = 'asleep'").all() as { body: string }[];
      const ok =
        thanked.map((row) => row.userId).join(",") === "other,rvsu,rvsuTexter,texter" &&
        thanked.every((row) => row.body === THANKS) &&
        thanked.every((row) => row.status === "queued") &&
        marked === "optedOutFriend,otherFriend,rvsuFriend,rvsuTexterFriend,texterFriend" &&
        morning.length === 1 && morning[0].body === THANKS;
      return ok ? undefined : JSON.stringify({ thanked, marked, morning });
    },
  },
];

// Delivers the student's digest `day` days after DUE_AT, as the queue would, and returns what was sent.
async function deliverOn(t: ReturnType<typeof setUp>, day: number): Promise<string[]> {
  const dueAt = new Date(Date.parse(DUE_AT) + day * 86_400_000).toISOString();
  t.fake.sqlite.exec(`UPDATE users SET nextSendAt = '${dueAt}'`);
  const before = t.sent.length;
  const output: Output = { name: "Test", send: async (_address, body) => (t.sent.push(body), { id: `day-${day}` }) };
  await sendQueuedDigest({ db: t.fake.db, outputs: { Test: output }, digest: { userId: "student", dueAt }, now: new Date(Date.parse(dueAt) + 30_000) });
  return t.sent.slice(before);
}

function check(ok: boolean, t: ReturnType<typeof setUp>): string | undefined {
  return ok ? undefined : `sent ${t.sent.length}, digest rows ${JSON.stringify(t.digestRows())}, nextSendAt ${t.nextSendAt()}`;
}

let failed = 0;
for (const testCase of cases) {
  const problem = await testCase.run();
  if (problem) failed++;
  console.log(`${problem ? "FAIL" : "pass"}  ${testCase.name}${problem ? `: ${problem}` : ""}`);
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
