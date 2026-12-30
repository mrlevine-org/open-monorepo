// Checks what the app shows and saves (#1335). A fake D1 only: no texts, no Canvas.
//   npm run test:app

import { appApi } from "../../src/appApi.ts";
import * as store from "../../src/core/store.ts";
import { appleLinks, forPhoneApp } from "../../src/phoneApp.ts";
import { signInApi } from "../../src/signIn.ts";
import { fakeD1 } from "../digest/fakeD1.ts";

const NOW = Date.parse("2026-12-30T18:00:00Z"); // Wednesday, 1:00 PM in New York
const DAY = 86_400_000;
const SAM = "s".repeat(22);
const ALEX = "a".repeat(22);
const ID = "0123456789abcdef0123456789abcdef";

type Answer = { status: number; problem?: string } & Record<string, any>;

// Sam, with Canvas connected and a few events, and Alex, with nothing. Each is signed in.
async function setUp() {
  const { db, sqlite } = fakeD1();
  const at = { ms: 0 };
  const pulls: string[] = [];
  sqlite.exec(`
    INSERT INTO users (id, name) VALUES ('sam', 'Sam'), ('alex', NULL);
    INSERT INTO contacts (userId, output, address) VALUES ('sam', 'Bandwidth', '+15555550123'), ('alex', 'Bandwidth', '+15555550199');
    INSERT INTO connections (userId, input, domain, accessToken, courses, groups) VALUES
      ('sam', 'canvas', 'fau.instructure.com', 'secret', '[{"id":1,"code":"ENC1101","name":"Writing","label":"ENC 1101"},{"id":2,"code":"BSC2010","name":"Biology"}]', '[{"id":11,"name":"Bio group"}]');
    INSERT INTO events (id, userId, title, dateTime, input, repeat, externalId, course, done, hidden) VALUES
      ('dentist', 'sam', 'Dentist', '2027-01-01T20:00:00.000Z', 'Bandwidth', NULL, NULL, NULL, 0, 0),
      ('stamps', 'sam', 'Buy stamps', NULL, 'Bandwidth', NULL, NULL, NULL, 0, 0),
      ('gym', 'sam', 'Gym', '2027-01-01T22:00:00.000Z', 'Bandwidth', 'weekly:1,5', NULL, NULL, 0, 0),
      ('quiz', 'sam', 'Chapter 5', '2027-01-03T04:59:00.000Z', 'canvas', NULL, 'quiz:5', 'BSC2010', 0, 0),
      ('fair', 'sam', 'Club fair', '2027-01-04T17:00:00.000Z', 'canvas', NULL, 'calendar_event:6', NULL, 0, 1),
      ('old', 'sam', 'Turned in', '2027-01-04T17:00:00.000Z', 'canvas', NULL, 'assignment:7', 'BSC2010', 1, 0);`);
  await store.addSession(db, SAM, "sam", new Date(NOW));
  await store.addSession(db, ALEX, "alex", new Date(NOW));
  const ask = async (method: string, path: string, body?: object, token: string | null = SAM): Promise<Answer> => {
    const headers = { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) };
    const request = new Request(`https://app.mytextmate.com/api/${path}`, { method, headers, ...(body && { body: JSON.stringify(body) }) });
    const response = (await appApi(request, { db, now: new Date(NOW + at.ms), pull: async (_db, userId) => void pulls.push(userId), connectionsKey: "", selling: null, payer: null, allow: async () => true }))!;
    const answer = await response.json();
    return { status: response.status, ...(Array.isArray(answer) ? { all: answer } : (answer as object)) };
  };
  const row = (id: string) => ({ ...sqlite.prepare("SELECT title, dateTime, remindAt, remindedAt, allDay, type, course, done, hidden, repeat FROM events WHERE id = ?").get(id) }) as Record<string, any>;
  const count = (sql: string) => Number(Object.values(sqlite.prepare(sql).get()!)[0]);
  const items = async () => (await ask("GET", "account")).items as Record<string, any>[];
  const lines = async () => {
    const { opener, items, todos } = await ask("GET", "list");
    return [opener, ...items.map((each: any) => `${each.when} ${each.text}`), ...todos.map((each: any) => each.text)];
  };
  const own = (change: object = {}) => ({ title: "Lab report", type: "", course: "", due: "2027-01-05T17:00", allDay: false, ...change });
  return { db, sqlite, at, pulls, ask, row, count, items, lines, own };
}

const cases: { name: string; run: () => Promise<unknown[][]> }[] = [
  {
    name: "the account shows their settings, school and events, hidden ones too, in their own time, and no secrets",
    run: async () => {
      const t = await setUp();
      const { person, items, courses, groups, ...rest } = await t.ask("GET", "account");
      const by = (id: string) => items.find((item: any) => item.id === id);
      return [
        [person.phone, "5555550123"],
        [person.school, { domain: "fau.instructure.com", name: "Florida Atlantic University", broken: false }],
        [[person.settings.sendTime, person.settings.days.length, person.settings.name, person.settings.hiddenCourses], ["08:00", 7, "Sam", []]],
        [items.map((item: any) => item.id).sort(), ["dentist", "fair", "gym", "quiz", "stamps"]],
        [by("dentist"), { id: "dentist", title: "Dentist", type: "", course: "", due: "2027-01-01T15:00", allDay: false, repeats: "", source: "text", hidden: false }],
        [[by("quiz").type, by("quiz").course, by("quiz").source, by("quiz").due], ["Quiz", "BSC2010", "canvas", "2027-01-02T23:59"]],
        [[by("fair").hidden, by("gym").repeats, by("stamps").due], [true, "every Monday and Friday", null]],
        [[courses, groups], [[{ value: 1, label: "ENC 1101" }, { value: 2, label: "BSC2010" }], [{ value: 11, label: "Bio group" }]]],
        [JSON.stringify([person, items, rest]).includes("secret"), false],
      ];
    },
  },
  {
    name: "nobody signed out gets in, and nobody reaches anyone else's events",
    run: async () => {
      const t = await setUp();
      const out = [];
      for (const [method, path] of [["GET", "account"], ["DELETE", "account"], ["PATCH", "settings"], ["PUT", "events/dentist"], ["DELETE", "events/dentist"], ["GET", "list"], ["POST", "school"]]) {
        out.push((await t.ask(method, path, method === "GET" ? undefined : {}, null)).status, (await t.ask(method, path, method === "GET" ? undefined : {}, "x".repeat(22))).status);
      }
      await t.ask("PUT", `events/${ID}`, t.own());
      const before = JSON.stringify([t.row("dentist"), t.row("quiz"), t.row(ID)]);
      const tries = [
        await t.ask("PUT", `events/${ID}`, t.own({ title: "Mine now" }), ALEX),
        await t.ask("PUT", "events/quiz", { hidden: true }, ALEX),
        await t.ask("DELETE", "events/dentist", undefined, ALEX),
        await t.ask("PUT", "events/dentist/done", { done: true }, ALEX),
      ];
      return [
        [new Set(out).size === 1 && out[0], 401],
        [JSON.stringify([t.row("dentist"), t.row("quiz"), t.row(ID)]), before],
        [tries.map(({ status }) => status), [409, 400, 200, 404]],
        [(await t.ask("GET", "account", undefined, ALEX)).items, []],
      ];
    },
  },
  {
    name: "a new event saves once however often it's sent, with its kind and class on the list, and a reminder when the list comes too late",
    run: async () => {
      const t = await setUp();
      await t.ask("PUT", `events/${ID}`, t.own({ title: "Chapter 6", type: "Exam", course: "BSC2010" }));
      const again = await t.ask("PUT", `events/${ID}`, t.own({ title: "Chapter 6", type: "Exam", course: "BSC2010" }));
      const tonight = "f".repeat(32);
      await t.ask("PUT", `events/${tonight}`, t.own({ title: "Call home", due: "2026-12-30T20:00" }));
      return [
        [again.status, 200],
        [t.count("SELECT COUNT(*) FROM events WHERE title = 'Chapter 6'"), 1],
        [[t.row(ID).dateTime, t.row(ID).remindAt], ["2027-01-05T22:00:00.000Z", null]],
        [t.row(tonight).remindAt, "2026-12-31T00:00:00.000Z"],
        [(await t.lines()).includes("Tue, Jan 5, 5:00 PM Exam: Chapter 6 (BSC2010)"), true],
        [(await t.lines())[0].includes("Exam in 5 days: BSC2010."), true],
      ];
    },
  },
  {
    name: "an event changes to a to-do and back, and a past, made-up or empty one is refused in words",
    run: async () => {
      const t = await setUp();
      await t.ask("PUT", "events/dentist", t.own({ title: "Dentist", due: null }));
      const todo = t.row("dentist").dateTime;
      await t.ask("PUT", "events/dentist", t.own({ title: "Dentist, again", due: "2027-01-06T09:30" }));
      const saved = t.row("dentist");
      const bad = [];
      for (const change of [{ due: "0002-01-05T10:00" }, { due: "2026-12-30T12:59" }, { due: "2027-02-31T10:00" }, { due: "soon" }, { due: undefined }, { title: "  " }, { title: 5 }]) bad.push((await t.ask("PUT", "events/dentist", t.own(change))).status);
      const past = await t.ask("PUT", "events/dentist", t.own({ due: "2026-12-30T12:59" }));
      return [
        [[todo, saved.title, saved.dateTime], [null, "Dentist, again", "2027-01-06T14:30:00.000Z"]],
        [bad, [400, 400, 400, 400, 400, 400, 400]],
        [past.problem, "That time has already passed. Pick one still ahead."],
        [t.row("dentist"), saved],
        [(await t.ask("PUT", "events/not-an-id", t.own())).status, 400],
        [(await t.ask("PUT", "events/gym", t.own({ title: "Gym", due: null }))).problem, "An event that repeats needs a date."],
      ];
    },
  },
  {
    name: "a new title keeps the reminder, sent or not, and a new time moves it by the same rules as a text",
    run: async () => {
      const t = await setUp();
      t.sqlite.exec(`UPDATE events SET remindAt = '2027-01-01T18:00:00.000Z' WHERE id = 'dentist';
        UPDATE events SET remindAt = '2027-01-01T21:00:00.000Z' WHERE id = 'gym';
        INSERT INTO events (id, userId, title, dateTime, input, remindAt) VALUES ('bus', 'sam', 'Leave for the bus', '2027-01-02T20:00:00.000Z', 'Bandwidth', '2027-01-02T20:00:00.000Z');
        INSERT INTO events (id, userId, title, dateTime, input, allDay) VALUES ('trip', 'sam', 'Trip', '2027-01-03T04:59:00.000Z', 'Bandwidth', 1);`);
      await t.ask("PUT", "events/dentist", t.own({ title: "Dr. Lee", due: "2027-01-01T15:00" }));
      const renamed = [t.row("dentist").title, t.row("dentist").remindAt];
      t.sqlite.exec("UPDATE events SET remindedAt = '2027-01-01T18:00:00.000Z' WHERE id = 'dentist'");
      await t.ask("PUT", "events/dentist", t.own({ title: "Dr. Lee, 2nd floor", due: "2027-01-01T15:00" }));
      const sent = t.row("dentist").remindedAt;
      await t.ask("PUT", "events/dentist", t.own({ title: "Dr. Lee", due: "2027-01-04T15:00" }));
      await t.ask("PUT", "events/gym", t.own({ title: "Gym", due: "2027-01-01T18:00" }));
      await t.ask("PUT", "events/bus", t.own({ title: "Leave for the bus", due: "2027-01-02T16:00" }));
      await t.ask("PUT", "events/trip", t.own({ title: "Trip", due: "2027-01-03T23:59", allDay: true }));
      return [
        [renamed, ["Dr. Lee", "2027-01-01T18:00:00.000Z"]],
        [sent, "2027-01-01T18:00:00.000Z"],
        [[t.row("dentist").remindAt, t.row("dentist").remindedAt], [null, null]],
        [[t.row("gym").remindAt, t.row("gym").repeat], ["2027-01-01T22:00:00.000Z", "weekly:1,5"]],
        [t.row("bus").remindAt, "2027-01-02T21:00:00.000Z"],
        [[t.row("trip").allDay, t.row("trip").remindAt], [1, null]],
      ];
    },
  },
  {
    name: "a finished event leaves the list and can come back until the night, and counts as one deadline met",
    run: async () => {
      const t = await setUp();
      const met = () => t.count("SELECT COALESCE(SUM(value), 0) FROM tallies WHERE name = 'deadlinesMet'");
      for (const id of ["dentist", "dentist", "stamps", "quiz"]) await t.ask("PUT", `events/${id}/done`, { done: true });
      const after = [(await t.lines()).join("|").match(/Dentist|stamps|Chapter/), met()];
      await t.ask("PUT", "events/dentist/done", { done: false });
      const back = [(await t.lines()).some((line) => line.endsWith("Dentist")), met()];
      await store.deleteDoneEvents(t.db);
      return [
        [after, [null, 1]],
        [back, [true, 0]],
        [["dentist", "stamps", "quiz"].map((id) => t.count(`SELECT COUNT(*) FROM events WHERE id = '${id}'`)), [1, 0, 1]],
        [(await t.ask("PUT", "events/stamps/done", { done: false })).problem, "That event is already gone."],
      ];
    },
  },
  {
    name: "a repeat finishes one day at a time, and comes back the same",
    run: async () => {
      const t = await setUp();
      const gym = async () => ((await t.ask("GET", "list")).items as any[]).filter(({ text }) => text.startsWith("Gym")).map(({ id }) => id);
      const first = await gym();
      await t.ask("PUT", "events/gym@2027-01-04/done", { done: true });
      const second = [await gym(), t.row("gym").dateTime];
      await t.ask("PUT", "events/gym@2027-01-01/done", { done: true });
      const both = [await gym(), t.row("gym").dateTime];
      await t.ask("PUT", "events/gym@2027-01-01/done", { done: false });
      await t.ask("PUT", "events/gym@2027-01-04/done", { done: false });
      const wrong = [];
      for (const id of ["gym", "gym@2027-01-02", "gym@nonsense"]) wrong.push((await t.ask("PUT", `events/${id}/done`, { done: true })).status);
      return [
        [first, ["gym@2027-01-01", "gym@2027-01-04"]],
        [second, [["gym@2027-01-01"], "2027-01-01T22:00:00.000Z"]],
        [both, [[], "2027-01-08T22:00:00.000Z"]],
        [[await gym(), t.row("gym").dateTime, t.row("gym").repeat], [first, "2027-01-01T22:00:00.000Z", "weekly:1,5"]],
        [wrong, [400, 400, 400]],
      ];
    },
  },
  {
    name: "a Canvas item only hides and shows; its words can't be changed, and it can't be deleted",
    run: async () => {
      const t = await setUp();
      await t.ask("PUT", "events/quiz", { hidden: true, title: "Hacked", due: null });
      await t.ask("PUT", "events/fair", { hidden: false });
      const shown = (await t.items()).filter((item) => item.source === "canvas").map((item) => [item.id, item.title, item.hidden]);
      return [
        [shown, [["fair", "Club fair", false], ["quiz", "Chapter 5", true]]],
        [JSON.parse(String(t.sqlite.prepare("SELECT muted FROM users WHERE id = 'sam'").get()!.muted)), { events: ["quiz:5"] }],
        [[(await t.ask("PUT", "events/quiz", t.own())).status, (await t.ask("DELETE", "events/quiz")).status, t.row("quiz").title], [400, 400, "Chapter 5"]],
      ];
    },
  },
  {
    name: "only the settings sent change, the next list moves with them, and a problem comes back in words",
    run: async () => {
      const t = await setUp();
      await t.ask("PATCH", "settings", { sendTime: "07:00", greeting: "Howdy" });
      const row = { ...t.sqlite.prepare("SELECT sendTime, greeting, name, timeZone, maxItems, showClass, skipDays, nextSendAt FROM users WHERE id = 'sam'").get() };
      const list = await t.ask("GET", "list");
      const none = await t.ask("PATCH", "settings", { days: [], lookAheadDays: 3 });
      const rude = await t.ask("PATCH", "settings", { name: "http://spam.example" });
      await t.ask("PATCH", "settings", { sendTime: "99:99", maxItems: 5000, timeZone: "Mars/Base", showClass: "yes" });
      const { settings } = (await t.ask("GET", "account")).person;
      return [
        [row, { sendTime: "07:00", greeting: "Howdy", name: "Sam", timeZone: null, maxItems: null, showClass: null, skipDays: null, nextSendAt: "2026-12-31T12:00:00.000Z" }],
        [[list.goesOut, list.opener.startsWith("Howdy Sam, here's your next 7 days:")], ["Thu, Dec 31, 7:00 AM", true]],
        [[none.status, none.problem], [400, "Pick at least one day. To stop all texts, text STOP."]],
        [rude.problem, 'Use up to 3 words, with letters only, like "Sam".'],
        [[settings.sendTime, settings.lookAheadDays, settings.maxItems, settings.timeZone, settings.name], ["07:00", 3, 6, "America/New_York", "Sam"]],
        [t.count("SELECT COUNT(*) FROM messages WHERE kind = 'settings' AND channel = 'app'") > 0, true],
      ];
    },
  },
  {
    name: "a hidden class goes at once, a shown one asks Canvas, and nothing they don't have can be hidden",
    run: async () => {
      const t = await setUp();
      const muted = () => JSON.parse(String(t.sqlite.prepare("SELECT muted FROM users WHERE id = 'sam'").get()!.muted));
      await t.ask("PATCH", "settings", { hiddenCourses: [2, 999], hiddenTypes: ["wiki_page", "nonsense"] });
      const hid = [muted(), t.count("SELECT COUNT(*) FROM events WHERE id = 'quiz'"), t.pulls.length];
      await t.ask("PATCH", "settings", { name: "Sammy" });
      const kept = muted();
      await t.ask("PATCH", "settings", { hiddenCourses: [] });
      return [
        [hid, [{ classes: [2], types: ["wiki_page"] }, 0, 0]],
        [kept, { classes: [2], types: ["wiki_page"] }],
        [[muted(), t.pulls], [{ types: ["wiki_page"] }, ["sam"]]],
      ];
    },
  },
  {
    name: "an empty list and one with every day off say so",
    run: async () => {
      const t = await setUp();
      const empty = await t.ask("GET", "list", undefined, ALEX);
      t.sqlite.exec("UPDATE users SET quietKey = 'clear' WHERE id = 'alex'");
      const quiet = await t.ask("GET", "list", undefined, ALEX);
      t.sqlite.exec("UPDATE users SET skipDays = '[0,1,2,3,4,5,6]' WHERE id = 'alex'");
      return [
        [[empty.opener, empty.items, empty.quiet], ["Good morning, all clear: nothing in the next 7 days.", [], false]],
        [quiet.quiet, true],
        [(await t.ask("GET", "list", undefined, ALEX)).goesOut, ""],
      ];
    },
  },
  {
    name: "connecting a school gives its own Canvas login, once, and only for one that can connect",
    run: async () => {
      const t = await setUp();
      const { all } = await t.ask("GET", "schools");
      const { url } = await t.ask("POST", "school", { domain: "fau.instructure.com" }, ALEX);
      const login = new URL(url);
      const link = await store.findLink(t.db, login.searchParams.get("state")!, "canvas");
      const refused = [];
      for (const domain of ["evil.example.com", "toString", "", 5, undefined]) refused.push((await t.ask("POST", "school", { domain })).status);
      return [
        [all.some((school: any) => school.name === "Florida Atlantic University"), true],
        [[login.origin, login.searchParams.get("redirect_uri")], ["https://fau.instructure.com", "https://app.mytextmate.com"]],
        [[link!.userId, link!.domain, link!.usedAt], ["alex", "fau.instructure.com", null]],
        [refused, [400, 400, 400, 400, 400]],
      ];
    },
  },
  {
    name: "deleting an account deletes everything of theirs, signs them out, and leaves everyone else's",
    run: async () => {
      const t = await setUp();
      await t.ask("PATCH", "settings", { name: "Sammy" });
      await t.ask("POST", "school", { domain: "fau.instructure.com" });
      t.sqlite.exec(`INSERT INTO codes (id, address, codeHash, createdAt) VALUES ('c', '+15555550123', 'x', '2026-12-30');
        INSERT INTO feedback (id, userId, body) VALUES ('f', 'sam', 'nice'); INSERT INTO leads (userId, domain) VALUES ('sam', 'x'); INSERT INTO sendLog (userId, date) VALUES ('sam', '2026-12-30');`);
      const gone = await t.ask("DELETE", "account");
      const tables = (t.sqlite.prepare("SELECT m.name FROM sqlite_master AS m WHERE m.type = 'table' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'userId')").all() as { name: string }[]).map(({ name }) => name);
      return [
        [gone.status, 200],
        [tables.filter((table) => t.count(`SELECT COUNT(*) FROM ${table} WHERE userId = 'sam'`) > 0), []],
        [t.count("SELECT COUNT(*) FROM users WHERE id = 'sam'") + t.count("SELECT COUNT(*) FROM codes") + t.count("SELECT COUNT(*) FROM optOuts"), 0],
        [(await t.ask("GET", "account")).status, 401],
        [(await t.ask("GET", "account", undefined, ALEX)).status, 200],
      ];
    },
  },
  {
    name: "after STOP the app says how to start again, and leaving for good keeps only the number",
    run: async () => {
      const t = await setUp();
      t.sqlite.exec("UPDATE users SET optedOut = 1 WHERE id = 'sam'");
      const stopped = await t.ask("GET", "account");
      await t.ask("DELETE", "account");
      return [
        [[stopped.status, stopped.problem!.includes("Text START")], [403, true]],
        [t.sqlite.prepare("SELECT address FROM optOuts").all().map((each: any) => each.address), ["+15555550123"]],
      ];
    },
  },
  {
    name: "a texted settings link opens their account while it works, and can't move or delete it",
    run: async () => {
      const t = await setUp();
      const [link, canvas] = ["l".repeat(22), "c".repeat(22)];
      for (const [token, purpose] of [[link, "settings"], [canvas, "canvas"]]) await store.createLink(t.db, token, { userId: "sam", purpose, expiresAt: new Date(NOW + 20 * 3_600_000) });
      const opened = await t.ask("GET", "account", undefined, link);
      const used = t.count("SELECT COUNT(*) FROM links WHERE usedAt IS NOT NULL");
      const saved = await t.ask("PATCH", "settings", { name: "Sammy" }, link);
      const refused = await t.ask("DELETE", "account", undefined, link);
      const request = new Request("https://app.mytextmate.com/api/phone", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${link}` }, body: JSON.stringify({ phone: "5555550188", code: "123456" }) });
      const moved = (await signInApi(request, { db: t.db, now: new Date(NOW), allow: async () => true, output: { name: "Bandwidth", send: async () => ({ id: "x" }) } }))!;
      const other = (await t.ask("GET", "account", undefined, canvas)).status;
      t.at.ms = 21 * 3_600_000;
      return [
        [[opened.person.phone, used, saved.status], ["5555550123", 1, 200]],
        [[refused.status, moved.status, refused.problem], [403, 403, "You're here from a texted link. For this, sign out, then sign in with your number."]],
        [t.count("SELECT COUNT(*) FROM users"), 2],
        [[other, (await t.ask("GET", "account", undefined, link)).status], [401, 401]],
      ];
    },
  },
  {
    name: "the phone app may ask, and other websites may not",
    run: async () => {
      let asked = 0;
      const ask = async (method: string, origin: string, path = "/api/account") => {
        const response = await forPhoneApp(new Request(`https://app.mytextmate.com${path}`, { method, headers: { Origin: origin } }), async () => (asked++, new Response("{}", { status: 401 })));
        return [response.status, response.headers.get("Access-Control-Allow-Origin")];
      };
      return [
        [[await ask("OPTIONS", "capacitor://localhost"), asked], [[204, "capacitor://localhost"], 0]],
        [await ask("GET", "https://localhost"), [401, "https://localhost"]],
        [[await ask("GET", "https://example.com"), await ask("OPTIONS", "https://localhost.example.com"), await ask("GET", "null")], [[401, null], [401, null], [401, null]]],
        [await ask("GET", "capacitor://localhost", "/park/data"), [401, null]],
        [[appleLinks(new Request("https://app.mytextmate.com/home")), appleLinks(new Request("https://app.mytextmate.com/.well-known/apple-app-site-association"))?.headers.get("Content-Type")], [null, "application/json"]],
      ];
    },
  },
  {
    name: "one person can't fill the database",
    run: async () => {
      const t = await setUp();
      t.sqlite.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) INSERT INTO events (id, userId, title, input) SELECT 'n' || i, 'alex', 'x', 'app' FROM n");
      const full = await t.ask("PUT", `events/${ID}`, t.own(), ALEX);
      t.sqlite.exec("DELETE FROM events WHERE id = 'n1'");
      return [
        [[full.status, full.problem], [409, "That's 500 events, the most we can keep. Finish or delete some first."]],
        [(await t.ask("PUT", `events/${ID}`, t.own(), ALEX)).status, 200],
        [(await t.ask("PUT", `events/${ID}`, t.own({ title: "x".repeat(5000) }), ALEX)).status, 200],
        [t.row(ID).title.length, 200],
        [(await t.ask("PUT", `events/${ID}`, t.own({ title: "x".repeat(30_000) }), ALEX)).status, 400],
      ];
    },
  },
];

let failed = 0;
for (const testCase of cases) {
  const wrong = (await testCase.run()).filter(([got, want]) => JSON.stringify(got) !== JSON.stringify(want));
  if (wrong.length) failed++;
  console.log(`${wrong.length ? "FAIL" : "pass"}  ${testCase.name}${wrong.map(([got, want]) => `\n        got ${JSON.stringify(got)}, not ${JSON.stringify(want)}`).join("")}`);
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
