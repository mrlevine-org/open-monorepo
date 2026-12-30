// Checks calendar links (#1336): reading a calendar file, and which links are read at all. Made-up calendars only; no
// request leaves the computer.
//   npm run test:calendar

import { appApi } from "../../src/appApi.ts";
import { PullFailed } from "../../src/core/digest.ts";
import * as store from "../../src/core/store.ts";
import { readCalendar } from "../../src/integrations/calendar/ics.ts";
import { calendarPull, safeUrl } from "../../src/integrations/calendar/pull.ts";
import { fakeD1 } from "../digest/fakeD1.ts";

const NOW = new Date("2026-12-30T18:00:00Z"); // Wednesday, 1:00 PM in New York
const KEY = Buffer.alloc(32, 7).toString("base64");
const TOKEN = "s".repeat(22);
const [ONE, TWO] = ["1".repeat(32), "2".repeat(32)];
const FEED = "https://calendar.example.org/private-abc123/basic.ics";

const withLogin = Object.assign(new URL("https://school.edu/a"), { username: "me", password: "pw" }).href;
const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const file = (...parts: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Swim team", ...parts, "END:VCALENDAR", ""].join("\r\n");
const read = (...parts: string[]) => readCalendar(file(...parts), "America/New_York", NOW).items.map(({ title, dateTime, allDay, course }) => [title, dateTime.toISOString().slice(0, 16), ...(allDay ? ["all day"] : []), ...(course ? [course] : [])]);
const EASTERN = ["BEGIN:VTIMEZONE", "TZID:Eastern Standard Time", "BEGIN:STANDARD", "DTSTART:16010101T020000", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11", "END:STANDARD", "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3", "END:DAYLIGHT", "END:VTIMEZONE"].join("\r\n");

async function setUp() {
  const { db, sqlite } = fakeD1();
  sqlite.exec(`INSERT INTO users (id) VALUES ('sam'), ('alex'); INSERT INTO contacts (userId, output, address) VALUES ('sam', 'Bandwidth', '+15555550123'), ('alex', 'Bandwidth', '+15555550199')`);
  await store.addSession(db, TOKEN, "sam", NOW);
  await store.addSession(db, "a".repeat(22), "alex", NOW);
  const web: Record<string, () => Response> = {};
  const asked: string[] = [];
  const logs: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    if (!web[url]) throw new TypeError(`fetch failed: ${url}`);
    return web[url]();
  }) as typeof fetch;
  for (const level of ["warn", "error", "log"] as const) if (level !== "log") console[level] = (...words: unknown[]) => void logs.push(words.join(" "));
  const allow = { ok: true };
  const ask = async (method: string, path: string, body?: object, token = TOKEN) => {
    const request = new Request(`https://app.mytextmate.com/api/${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, ...(body && { body: JSON.stringify(body) }) });
    const response = (await appApi(request, { db, now: NOW, pull: async () => {}, connectionsKey: KEY, selling: null, payer: null, allow: async () => allow.ok }))!;
    return { status: response.status, ...((await response.json()) as Record<string, any>) };
  };
  const titles = () => sqlite.prepare("SELECT title FROM events ORDER BY dateTime").all().map((row: any) => row.title);
  const texts: string[] = [];
  const outputs = { Bandwidth: { name: "Bandwidth", send: async (_to: string, body: string) => (texts.push(body), { id: `t${texts.length}` }) } };
  const pull = () => calendarPull(KEY, outputs)(db, "sam", NOW).then(() => "ok", (error) => (error instanceof PullFailed ? error.source : String(error)));
  return { db, sqlite, web, asked, logs, allow, ask, titles, pull, texts };
}

const swim = (day = "0104") => event("UID:swim", "SUMMARY:Swim practice", `DTSTART:2027${day}T220000Z`);
const meet = event("UID:meet", "SUMMARY:Swim meet", "DTSTART;VALUE=DATE:20270109");

const cases: { name: string; run: () => Promise<unknown[][]> }[] = [
  {
    name: "times are read in UTC, a named zone, a zone the file defines, the person's own, or all day",
    run: async () => [
      [read(event("UID:1", "SUMMARY:UTC", "DTSTART:20270104T220000Z")), [["UTC", "2027-01-04T22:00"]]],
      [read(event("UID:1", "SUMMARY:Pacific", "DTSTART;TZID=America/Los_Angeles:20270104T090000")), [["Pacific", "2027-01-04T17:00"]]],
      [read(EASTERN, event("UID:1", "SUMMARY:Outlook", "DTSTART;TZID=Eastern Standard Time:20270104T090000")), [["Outlook", "2027-01-04T14:00"]]],
      [read(EASTERN, event("UID:1", "SUMMARY:Outlook, summer", "DTSTART;TZID=Eastern Standard Time:20270704T090000")), [["Outlook, summer", "2027-07-04T13:00"]]],
      [read(event("UID:1", "SUMMARY:Floating", "DTSTART:20270104T090000")), [["Floating", "2027-01-04T14:00"]]],
      [read(meet), [["Swim meet", "2027-01-10T04:59", "all day"]]],
    ],
  },
  {
    name: "a repeat shows each time for 60 days, across a clock change, without the ones skipped, moved or cancelled",
    run: async () => {
      const weekly = ["UID:club", "SUMMARY:Club", "DTSTART;TZID=America/New_York:20200106T170000", "RRULE:FREQ=WEEKLY;BYDAY=MO", "EXDATE;TZID=America/New_York:20270111T170000"];
      const moved = event("UID:club", "SUMMARY:Club, moved", "RECURRENCE-ID;TZID=America/New_York:20270118T170000", "DTSTART;TZID=America/New_York:20270119T180000");
      const off = event("UID:club", "SUMMARY:Club", "RECURRENCE-ID;TZID=America/New_York:20270125T170000", "DTSTART;TZID=America/New_York:20270125T170000", "STATUS:CANCELLED");
      const club = read(event(...weekly), moved, off).sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      const spring = readCalendar(file(event("UID:a", "SUMMARY:A", "DTSTART;TZID=America/New_York:20270301T170000", "RRULE:FREQ=WEEKLY;COUNT=3")), "America/New_York", new Date("2027-02-20T00:00:00Z")).items;
      return [
        [club, [["Club", "2027-01-04T22:00"], ["Club, moved", "2027-01-19T23:00"], ["Club", "2027-02-01T22:00"], ["Club", "2027-02-08T22:00"], ["Club", "2027-02-15T22:00"], ["Club", "2027-02-22T22:00"]]],
        [spring.map(({ dateTime }) => dateTime.toISOString().slice(5, 16)), ["03-01T22:00", "03-08T22:00", "03-15T21:00"]],
      ];
    },
  },
  {
    name: "Canvas's own calendar gives each item its class, and past, cancelled and untimed events are left out",
    run: async () => [
      [read(event("UID:event-assignment-12", "SUMMARY:Essay 2 [ENC1101]", "DTSTART;VALUE=DATE:20270105")), [["Essay 2", "2027-01-06T04:59", "all day", "ENC1101"]]],
      [read(event("UID:x", "SUMMARY:Party [bring snacks]", "DTSTART:20270105T000000Z")), [["Party [bring snacks]", "2027-01-05T00:00"]]],
      [read(event("UID:x", "SUMMARY:Old", "DTSTART:20261230T170000Z"), event("UID:y", "SUMMARY:Off", "DTSTART:20270105T000000Z", "STATUS:CANCELLED"), event("UID:z", "SUMMARY:No time")), []],
      [read(event("UID:x", "DTSTART:20270105T000000Z")), [["Calendar event", "2027-01-05T00:00"]]],
    ],
  },
  {
    name: "a rule made to run forever stops",
    run: async () => {
      const start = Date.now();
      const items = readCalendar(file(event("UID:x", "SUMMARY:Spam", "DTSTART:20200101T000000Z", "RRULE:FREQ=SECONDLY"), event("UID:y", "SUMMARY:More", "DTSTART:20261231T000000Z", "RRULE:FREQ=MINUTELY")), "America/New_York", NOW).items;
      return [[items.length <= 2000, true], [Date.now() - start < 5000, true]];
    },
  },
  {
    name: "only an address on the open internet is read, always over https",
    run: async () => [
      [["webcal://p1.icloud.com/a.ics", "http://school.edu/a.ics", " https://calendar.google.com/a/basic.ics "].map((link) => safeUrl(link)?.href), ["https://p1.icloud.com/a.ics", "https://school.edu/a.ics", "https://calendar.google.com/a/basic.ics"]],
      [
        ["https://127.0.0.1/a", "https://10.0.0.5/a", "https://2130706433/a", "https://0x7f.1/a", "https://[::1]/a", "https://localhost/a", "https://router.local/a", "https://db.internal/a", "https://printer/a", "https://school.edu:8443/a", withLogin, "https://app.mytextmate.com/park", "https://localhost./a", "file:///etc/passwd", "ftp://school.edu/a", "javascript:alert(1)", "not a link", ""].filter((link) => safeUrl(link)),
        [],
      ],
    ],
  },
  {
    name: "a new link is read once, brings its events, and is saved encrypted, never sent back or logged",
    run: async () => {
      const t = await setUp();
      t.web[FEED] = () => new Response(file(swim(), meet));
      const saved = await t.ask("PUT", `calendars/${ONE}`, { name: "", url: FEED });
      const account = await t.ask("GET", "account");
      const row = t.sqlite.prepare("SELECT url FROM calendars").get() as { url: string };
      await t.ask("PUT", `calendars/${ONE}`, { name: "Swim club", url: "" });
      t.web[FEED] = () => new Response("down", { status: 503 });
      await t.pull();
      return [
        [saved.status, 200],
        [account.calendars, [{ id: ONE, name: "Swim team", url: "", site: "calendar.example.org", broken: false }]],
        [account.items.map((item: any) => [item.title, item.source, item.due, item.allDay]), [["Swim practice", "calendar", "2027-01-04T17:00", false], ["Swim meet", "calendar", "2027-01-09T23:59", true]]],
        [[row.url.startsWith("v1:"), row.url.includes("abc123"), JSON.stringify(account).includes("abc123"), t.logs.join().includes("abc123")], [true, false, false, false]],
        [(await t.ask("GET", "account")).calendars[0].name, "Swim club"],
      ];
    },
  },
  {
    name: "each pull follows the calendar: moved, new and removed, with done and hidden kept, and other calendars left alone",
    run: async () => {
      const t = await setUp();
      const other = "https://school.example.org/feed.ics";
      t.web[FEED] = () => new Response(file(swim(), meet));
      t.web[other] = () => new Response(file(event("UID:swim", "SUMMARY:Chess", "DTSTART:20270105T220000Z")));
      await t.ask("PUT", `calendars/${ONE}`, { name: "", url: FEED });
      await t.ask("PUT", `calendars/${TWO}`, { name: "", url: other });
      const id = (title: string) => (t.sqlite.prepare("SELECT id FROM events WHERE title = ?").get(title) as { id: string }).id;
      await t.ask("PUT", `events/${id("Swim meet")}`, { hidden: true });
      await t.ask("PUT", `events/${id("Chess")}/done`, { done: true });
      t.web[FEED] = () => new Response(file(meet, event("UID:new", "SUMMARY:Banquet", "DTSTART:20270112T220000Z")));
      const pulled = await t.pull();
      const after = t.sqlite.prepare("SELECT title, done, hidden FROM events ORDER BY dateTime").all().map((row: any) => Object.values(row));
      await t.ask("DELETE", `calendars/${ONE}`, undefined, "a".repeat(22));
      const others = t.titles().length;
      await t.ask("DELETE", `calendars/${ONE}`);
      return [[pulled, "ok"], [after, [["Chess", 1, 0], ["Swim meet", 0, 1], ["Banquet", 0, 0]]], [others, 3], [t.titles(), ["Chess"]]];
    },
  },
  {
    name: "a wrong link is refused in words, and one that leads inside is never followed",
    run: async () => {
      const t = await setUp();
      const add = async (url: unknown) => t.ask("PUT", `calendars/${ONE}`, { name: "", url });
      t.web["https://a.example.org/page"] = () => new Response("<html>Sign in</html>");
      t.web["https://a.example.org/gone"] = () => new Response("", { status: 404 });
      t.web["https://a.example.org/down"] = () => new Response("", { status: 500 });
      t.web["https://a.example.org/inside"] = () => new Response("", { status: 302, headers: { Location: "http://169.254.169.254/latest" } });
      t.web["https://a.example.org/around"] = () => new Response("", { status: 302, headers: { Location: "/around" } });
      t.web["https://a.example.org/moved"] = () => new Response("", { status: 301, headers: { Location: "https://b.example.org/real" } });
      t.web["https://b.example.org/real"] = () => new Response(file(swim()));
      t.web["https://a.example.org/huge"] = () => new Response("x".repeat(6_000_000));
      const bad = [];
      for (const path of ["page", "gone", "inside", "around", "huge"]) bad.push((await add(`https://a.example.org/${path}`)).problem);
      const answers = [(await add("https://a.example.org/down")).status, (await add("https://nowhere.example.org/x")).status, (await add(5)).status, (await add("https://a.example.org/moved")).status];
      t.allow.ok = false;
      return [
        [[...new Set(bad)], ["That link isn't a calendar we can read. Copy its .ics link and try again."]],
        [answers, [502, 502, 400, 200]],
        [t.asked.some((url) => url.includes("169.254")), false],
        [(await add(FEED)).status, 429],
      ];
    },
  },
  {
    name: "a calendar that doesn't answer keeps its events and says so, and one that's gone is texted about once and asked no more",
    run: async () => {
      const t = await setUp();
      t.web[FEED] = () => new Response(file(swim()));
      await t.ask("PUT", `calendars/${ONE}`, { name: "", url: FEED });
      const results = [];
      for (const answer of [() => new Response("", { status: 503 }), () => new Response("<html>"), () => new Response("", { status: 404 })]) {
        t.web[FEED] = answer;
        results.push(await t.pull());
      }
      const asked = t.asked.length;
      const again = await t.pull();
      return [
        [results, ["Your calendar", "Your calendar", "ok"]],
        [[again, t.asked.length, t.titles()], ["ok", asked, ["Swim practice"]]],
        [(await t.ask("GET", "account")).calendars[0].broken, true],
        [t.texts, ['Your calendar "Swim team" stopped connecting to MyTextMate, so new events won\'t show up. Text SETTINGS to add its link again.']],
      ];
    },
  },
  {
    name: "ten calendars at most, and nobody can take over someone else's",
    run: async () => {
      const t = await setUp();
      t.web[FEED] = () => new Response(file(swim()));
      const statuses = [];
      for (let i = 0; i < 11; i++) statuses.push((await t.ask("PUT", `calendars/${i.toString(16).repeat(32)}`, { name: "", url: FEED })).status);
      const stolen = [await t.ask("PUT", `calendars/${"0".repeat(32)}`, { name: "Mine", url: FEED }, "a".repeat(22)), await t.ask("PUT", `calendars/${"0".repeat(32)}`, { name: "Mine", url: "" }, "a".repeat(22))];
      return [
        [statuses, [...Array(10).fill(200), 409]],
        [stolen.map(({ status }) => status), [409, 400]],
        [t.sqlite.prepare("SELECT COUNT(*) AS n FROM calendars WHERE userId = 'alex' OR name = 'Mine'").get(), { n: 0 }],
        [(t.sqlite.prepare("SELECT COUNT(*) AS n FROM events WHERE userId = 'alex'").get() as { n: number }).n, 0],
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
