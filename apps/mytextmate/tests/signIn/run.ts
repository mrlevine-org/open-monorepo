// Checks signing in to the app with a code by text (#1334). Fake sends and a fake D1 only.
//   npm run test:sign-in

import type { Output } from "../../src/core/output.ts";
import * as store from "../../src/core/store.ts";
import { appApi } from "../../src/appApi.ts";
import { codeText, type Review, reviewFrom, SESSION_MS, signInApi } from "../../src/signIn.ts";
import { fakeD1 } from "../digest/fakeD1.ts";

const START = Date.parse("2026-12-30T18:00:00Z");
const MINUTE = 60_000;
const DAY = 86_400_000;
const PHONE = "5555550123";
const ADDRESS = `+1${PHONE}`;

// The app against a fresh database, with a clock to move and every text caught.
function setUp() {
  const { db, sqlite } = fakeD1();
  const texts: { to: string; body: string }[] = [];
  const at: { ms: number; allow: boolean; broken: boolean; review?: Review | null } = { ms: 0, allow: true, broken: false };
  const output: Output = {
    name: "Bandwidth",
    send: async (to, body) => {
      if (at.broken) throw new Error("down");
      texts.push({ to, body });
      return { id: "sent" };
    },
  };
  const ask = async (method: string, path: string, body?: object, token?: string, type = "application/json") => {
    const headers = { "Content-Type": type, ...(token && { Authorization: `Bearer ${token}` }) };
    const request = new Request(`https://app.mytextmate.com/api/${path}`, { method, headers, ...(body && { body: JSON.stringify(body) }) });
    const now = new Date(START + at.ms);
    const response = ((await signInApi(request, { db, output, now, allow: async () => at.allow, review: at.review })) ?? (await appApi(request, { db, now, pull: async () => {}, connectionsKey: "", allow: async () => true })))!;
    return { status: response.status, ...((await response.json()) as { token?: string; isNew?: boolean; person?: { phone: string }; problem?: string }) };
  };
  const lastCode = () => texts.at(-1)!.body.match(/\d{6}/)![0];
  const signIn = async (phone = PHONE) => {
    await ask("POST", "code", { phone });
    return ask("POST", "session", { phone, code: lastCode(), timeZone: "America/Chicago" });
  };
  const wrong = () => (lastCode() === "111111" ? "222222" : "111111");
  const count = (sql: string) => Number(Object.values(sqlite.prepare(sql).get()!)[0]);
  return { db, sqlite, texts, at, ask, lastCode, signIn, wrong, count };
}

const cases: { name: string; run: () => Promise<unknown[][]> }[] = [
  {
    name: "the stores' reviewers sign in with a fixed code, which texts nothing and opens only their account",
    run: async () => {
      const t = setUp();
      const review = { phone: "8505550142", code: "246810" };
      const enter = async (phone: string, code: string) => {
        await t.ask("POST", "code", { phone });
        const { status, token } = await t.ask("POST", "session", { phone, code });
        return token ? (await t.ask("GET", "account", undefined, token)).person?.phone : status;
      };
      const off = await enter(review.phone, review.code);
      const sentWhileOff = t.texts.splice(0).length;
      t.at.review = review;
      const inside = await enter(review.phone, review.code);
      const texted = t.texts.length + t.count("SELECT COUNT(*) FROM messages");
      const wrong = await enter(review.phone, "135791");
      const others = await enter(PHONE, review.code);
      const saved = [JSON.stringify(review), undefined, "{", JSON.stringify({ ...review, phone: "8505551234" }), JSON.stringify({ ...review, code: "1" })].map(reviewFrom);
      return [
        [[off, sentWhileOff], [400, 1]],
        [[inside, texted, t.count("SELECT COUNT(*) FROM users WHERE pausedAt IS NOT NULL")], [review.phone, 0, 1]],
        [[wrong, others], [400, 400]],
        [saved, [review, null, null, null, null]],
      ];
    },
  },
  {
    name: "a setup screen is counted with nothing about who, and only a real one",
    run: async () => {
      const t = setUp();
      const answers = [];
      for (const step of [1, 1, 2, 7, 0, 8, "x", 1.5]) answers.push((await t.ask("POST", "setup", { step })).status);
      return [
        [answers, [200, 200, 200, 200, 400, 400, 400, 400]],
        [t.sqlite.prepare("SELECT * FROM setupCounts ORDER BY step").all().map((row) => Object.values(row)), [["2026-12-30", 1, 2], ["2026-12-30", 2, 1], ["2026-12-30", 7, 1]]],
      ];
    },
  },
  {
    name: "a new person joins: the approved words, their time zone, one welcome with STOP, and no other text",
    run: async () => {
      const t = setUp();
      const session = await t.signIn();
      const user = t.sqlite.prepare("SELECT source, timeZone, quietKey FROM users").get();
      const welcome = t.sqlite.prepare("SELECT kind, status, body FROM messages").all() as { kind: string; status: string; body: string }[];
      return [
        [t.texts, [{ to: ADDRESS, body: codeText(t.lastCode()) }]],
        [codeText("123456"), "Your MyTextMate code is 123456. It works for 10 minutes. Don't share it with anyone."],
        [[session.status, session.isNew], [200, true]],
        [{ ...user }, { source: "app", timeZone: "America/Chicago", quietKey: "clear" }],
        [welcome.map(({ kind, status }) => [kind, status]), [["welcome", "queued"]]],
        [welcome[0].body.includes("Reply STOP to opt out."), true],
        [(await t.ask("GET", "account", undefined, session.token)).person?.phone, PHONE],
      ];
    },
  },
  {
    name: "someone already here signs in to their own account, with nothing changed and no welcome",
    run: async () => {
      const t = setUp();
      t.sqlite.exec(`INSERT INTO users (id, timeZone) VALUES ('sam', 'America/Denver'); INSERT INTO contacts (userId, output, address) VALUES ('sam', 'Bandwidth', '${ADDRESS}')`);
      const session = await t.signIn();
      return [
        [session.isNew, false],
        [t.count("SELECT COUNT(*) FROM users"), 1],
        [t.count("SELECT COUNT(*) FROM messages"), 0],
        [t.sqlite.prepare("SELECT timeZone FROM users").get()!.timeZone, "America/Denver"],
      ];
    },
  },
  {
    name: "asking for a code to an imported account's number doesn't start its texts, and signing in does",
    run: async () => {
      const t = setUp();
      t.sqlite.exec(`INSERT INTO users (id, importedAt) VALUES ('old', '2026-11-14'); INSERT INTO contacts (userId, output, address) VALUES ('old', 'Bandwidth', '${ADDRESS}')`);
      await t.ask("POST", "code", { phone: PHONE });
      const asked = (await store.listUnscheduledUsers(t.db)).length;
      await t.ask("POST", "session", { phone: PHONE, code: t.lastCode() });
      return [[asked, 0], [(await store.listUnscheduledUsers(t.db)).length, 1], [t.count("SELECT COUNT(*) FROM users"), 1]];
    },
  },
  {
    name: "a code works once, for 10 minutes, for 5 tries, and only the newest one",
    run: async () => {
      const once = setUp();
      await once.signIn();
      const again = await once.ask("POST", "session", { phone: PHONE, code: once.lastCode() });

      const late = setUp();
      await late.ask("POST", "code", { phone: PHONE });
      late.at.ms = 10 * MINUTE;
      const expired = await late.ask("POST", "session", { phone: PHONE, code: late.lastCode() });

      const guess = setUp();
      await guess.ask("POST", "code", { phone: PHONE });
      const guesses = [];
      for (let i = 0; i < 5; i++) guesses.push((await guess.ask("POST", "session", { phone: PHONE, code: guess.wrong() })).status);
      const sixth = await guess.ask("POST", "session", { phone: PHONE, code: guess.lastCode() });

      const two = setUp();
      await two.ask("POST", "code", { phone: PHONE });
      const first = two.lastCode();
      do {
        two.at.ms += 61 * MINUTE;
        await two.ask("POST", "code", { phone: PHONE });
      } while (two.lastCode() === first);
      const old = await two.ask("POST", "session", { phone: PHONE, code: first });
      const newest = await two.ask("POST", "session", { phone: PHONE, code: two.lastCode() });
      const other = await two.ask("POST", "session", { phone: "5555550199", code: two.lastCode() });
      return [[again.status, 400], [expired.status, 400], [guesses, [400, 400, 400, 400, 400]], [sixth.status, 400], [old.status, 400], [newest.status, 200], [other.status, 400]];
    },
  },
  {
    name: "two right tries at once sign in only one",
    run: async () => {
      const t = setUp();
      await t.ask("POST", "code", { phone: PHONE });
      const body = { phone: PHONE, code: t.lastCode() };
      const both = await Promise.all([t.ask("POST", "session", body), t.ask("POST", "session", body)]);
      return [[both.map(({ status }) => status).sort(), [200, 400]]];
    },
  },
  {
    name: "a number gets 3 codes an hour and 6 a day, and everyone together 500 an hour",
    run: async () => {
      const t = setUp();
      const hour = [];
      for (let i = 0; i < 4; i++) hour.push((await t.ask("POST", "code", { phone: PHONE })).status);
      const day = [];
      for (let i = 1; i <= 4; i++) {
        t.at.ms = i * 61 * MINUTE;
        day.push((await t.ask("POST", "code", { phone: PHONE })).status);
      }
      const all = setUp();
      const insert = all.sqlite.prepare("INSERT INTO codes (id, address, codeHash, createdAt) VALUES (?, ?, '', ?)");
      for (let i = 0; i < 499; i++) insert.run(String(i), `+1555555${1000 + i}`, new Date(START - MINUTE).toISOString());
      const last = [(await all.ask("POST", "code", { phone: PHONE })).status, (await all.ask("POST", "code", { phone: "5555550199" })).status];
      return [[hour, [200, 200, 200, 429]], [day, [200, 200, 200, 429]], [t.texts.length, 6], [last, [200, 429]]];
    },
  },
  {
    name: "a number that texted STOP, or refuses texts, gets none, and the answer doesn't say so",
    run: async () => {
      const t = setUp();
      t.sqlite.exec(`INSERT INTO users (id, optedOut) VALUES ('stop', 1), ('refuses', 0);
        INSERT INTO contacts (userId, output, address, stoppedAt) VALUES ('stop', 'Bandwidth', '+15555550101', NULL), ('refuses', 'Bandwidth', '+15555550102', '2026-12-01');
        INSERT INTO optOuts (output, address) VALUES ('Bandwidth', '+15555550103')`);
      const answers = [];
      for (const phone of ["5555550101", "5555550102", "5555550103", PHONE]) answers.push(await t.ask("POST", "code", { phone }));
      return [[answers, Array(4).fill({ status: 200 })], [t.texts.map(({ to }) => to), [ADDRESS]]];
    },
  },
  {
    name: "bad asks are refused: numbers that can't be, other content types, and too many from one place",
    run: async () => {
      const t = setUp();
      const bad = [];
      for (const phone of ["", "123", "1555555012", "9005550123", "+15555550123", 5555550123, null]) bad.push((await t.ask("POST", "code", { phone })).status);
      const form = await t.ask("POST", "code", { phone: PHONE }, undefined, "text/plain");
      t.at.allow = false;
      const busy = [(await t.ask("POST", "code", { phone: PHONE })).status, (await t.ask("POST", "session", { phone: PHONE, code: "123456" })).status];
      return [[bad, Array(7).fill(400)], [form.status, 400], [busy, [429, 429]], [t.texts.length, 0]];
    },
  },
  {
    name: "a code that didn't send says so, and doesn't count toward the limit",
    run: async () => {
      const t = setUp();
      t.at.broken = true;
      const answer = await t.ask("POST", "code", { phone: PHONE });
      return [[answer.status, 502], [t.count("SELECT COUNT(*) FROM codes"), 0]];
    },
  },
  {
    name: "nothing saved can sign anyone in: no code or token as it was sent",
    run: async () => {
      const t = setUp();
      const { token } = await t.signIn();
      const saved = JSON.stringify([t.sqlite.prepare("SELECT * FROM codes").all(), t.sqlite.prepare("SELECT * FROM sessions").all(), t.sqlite.prepare("SELECT * FROM messages").all()]);
      return [[saved.includes(token!), false], [new RegExp(`"${t.lastCode()}"|code is`).test(saved), false]];
    },
  },
  {
    name: "a phone stays signed in while it's used, and is out after 90 days without",
    run: async () => {
      const t = setUp();
      const { token } = await t.signIn();
      const status = async () => (await t.ask("GET", "account", undefined, token)).status;
      t.at.ms = 89 * DAY;
      const used = await status();
      t.at.ms = 178 * DAY;
      const still = await status();
      t.at.ms += SESSION_MS;
      const out = await status();
      await store.deleteOldSignIns(t.db, new Date(START + t.at.ms), new Date(START + t.at.ms - SESSION_MS + 1));
      return [[[used, still, out], [200, 200, 401]], [t.count("SELECT (SELECT COUNT(*) FROM codes) + (SELECT COUNT(*) FROM sessions)"), 0]];
    },
  },
  {
    name: "signing out ends only this phone's session, and a made-up or missing token gets nothing",
    run: async () => {
      const t = setUp();
      const one = (await t.signIn()).token;
      const two = (await t.signIn()).token;
      await t.ask("DELETE", "session", undefined, one);
      const answers = [];
      for (const token of [one, two, "x".repeat(22), "' OR 1=1 --", undefined]) answers.push((await t.ask("GET", "account", undefined, token)).status);
      return [[answers, [401, 200, 401, 401, 401]]];
    },
  },
  {
    name: "someone sets up with no number, isn't texted, and keeps what they put in once they give it",
    run: async () => {
      const t = setUp();
      const { token } = await t.ask("POST", "guest", { timeZone: "America/Chicago" });
      const phone = (await t.ask("GET", "account", undefined, token)).person?.phone;
      await t.ask("PUT", `events/${"e".repeat(32)}`, { title: "Dentist", type: "", course: "", due: "2026-12-30T15:00", allDay: false }, token);
      await t.ask("PATCH", "settings", { sendTime: "20:00" }, token);
      t.sqlite.exec(`UPDATE users SET nextSendAt = '${new Date(START).toISOString()}'; UPDATE events SET remindAt = '${new Date(START).toISOString()}'`);
      const late = new Date(START + DAY);
      const due = async () => [(await store.claimDueDigests(t.db, late, late)).length, (await store.listDueReminders(t.db, late)).length];
      const asGuest = await due();
      t.sqlite.exec("UPDATE users SET nextSendAt = NULL");
      asGuest.push((await store.listUnscheduledUsers(t.db)).length);
      await t.ask("POST", "code", { phone: PHONE });
      const joined = await t.ask("POST", "phone", { phone: PHONE, code: t.lastCode() }, token);
      const user = t.sqlite.prepare("SELECT source, timeZone, sendTime FROM users").get();
      return [
        [[phone, asGuest], ["", [0, 0, 0]]],
        [[joined.status, joined.token], [200, undefined]],
        [{ ...user }, { source: "app", timeZone: "America/Chicago", sendTime: "20:00" }],
        [(await t.ask("GET", "account", undefined, token)).person?.phone, PHONE],
        [[t.count("SELECT COUNT(*) FROM events"), t.count("SELECT COUNT(*) FROM messages WHERE kind = 'welcome'"), t.texts.length], [1, 1, 1]],
        [[(await store.listUnscheduledUsers(t.db)).length, (await due())[1]], [1, 1]],
      ];
    },
  },
  {
    name: "setting up with a number that has an account opens that one, with what they put in and one working Canvas",
    run: async () => {
      const after = async (own: string) => {
        const t = setUp();
        t.sqlite.exec(`INSERT INTO users (id, sendTime) VALUES ('sam', '09:00'); INSERT INTO contacts (userId, output, address) VALUES ('sam', 'Bandwidth', '${ADDRESS}');
          INSERT INTO events (id, userId, title, dateTime, input) VALUES ('old', 'sam', 'Old', '2027-01-05T15:00:00Z', 'Bandwidth'); ${own}`);
        const { token } = await t.ask("POST", "guest", {});
        const guest = t.sqlite.prepare("SELECT id FROM users WHERE source = 'guest'").get()!.id;
        t.sqlite.exec(`INSERT INTO events (id, userId, title, dateTime, input, externalId) VALUES ('typed', '${guest}', 'Dentist', '2027-01-05T15:00:00Z', 'app', NULL),
            ('swim', '${guest}', 'Swim', '2027-01-05T15:00:00Z', 'calendar', 'ics:k:1'), ('essay', '${guest}', 'Essay', '2027-01-05T15:00:00Z', 'canvas', 'assignment:1');
          INSERT INTO calendars (id, userId, name, url, site) VALUES ('k', '${guest}', 'Swim team', 'secret', 'example.org');
          INSERT INTO connections (userId, input, domain, accessToken) VALUES ('${guest}', 'canvas', 'new.example.edu', 'new');`);
        await t.ask("POST", "code", { phone: PHONE });
        const wrong = await t.ask("POST", "phone", { phone: PHONE, code: t.wrong() }, token);
        const joined = await t.ask("POST", "phone", { phone: PHONE, code: t.lastCode() }, token);
        const all = (sql: string) => t.sqlite.prepare(sql).all().map((row) => Object.values(row).join(" "));
        return {
          answers: [wrong.status, wrong.token, (await t.ask("GET", "account", undefined, joined.token)).person?.phone, (await t.ask("GET", "account", undefined, token)).status],
          users: all("SELECT id, sendTime FROM users"),
          events: all("SELECT id FROM events WHERE userId = 'sam' ORDER BY id"),
          kept: [...all("SELECT name FROM calendars WHERE userId = 'sam'"), ...all("SELECT domain FROM connections")],
          texts: t.count("SELECT COUNT(*) FROM messages"),
        };
      };
      const canvas = (brokenAt: string) => `INSERT INTO connections (userId, input, domain, accessToken, brokenAt) VALUES ('sam', 'canvas', 'old.example.edu', 'old', ${brokenAt});`;
      const same = { answers: [400, undefined, PHONE, 401], users: ["sam 09:00"], texts: 0 };
      const moved = { ...same, events: ["essay", "old", "swim", "typed"], kept: ["Swim team", "new.example.edu"] };
      const sorted = (one: object) => Object.fromEntries(Object.entries(one).sort());
      return [
        [sorted(await after("")), sorted(moved)],
        [sorted(await after(canvas("'2026-12-01T00:00:00Z'"))), sorted(moved)],
        [sorted(await after(canvas("NULL"))), sorted({ ...same, events: ["old", "swim", "typed"], kept: ["Swim team", "old.example.edu"] })],
      ];
    },
  },
  {
    name: "a setup left behind is deleted after a day with what's in it, and 500 an hour is the most",
    run: async () => {
      const t = setUp();
      const { token } = await t.ask("POST", "guest", {});
      await t.ask("PUT", `events/${"e".repeat(32)}`, { title: "Dentist", type: "", course: "", due: null, allDay: false }, token);
      await t.signIn();
      await store.deleteOldGuests(t.db, new Date(START - 1));
      const kept = t.count("SELECT COUNT(*) FROM users");
      await store.deleteOldGuests(t.db, new Date(START + 1));
      const left = [t.count("SELECT COUNT(*) FROM users"), t.count("SELECT COUNT(*) FROM events"), t.count("SELECT COUNT(*) FROM sessions")];
      for (let i = 0; i < 500; i++) await store.addGuest(t.db, null, new Date(START), { since: new Date(START - DAY), max: 500 });
      const full = (await t.ask("POST", "guest", {})).status;
      t.at.allow = false;
      return [
        [[kept, left], [2, [1, 0, 1]]],
        [[full, (await t.ask("POST", "guest", {})).status], [429, 429]],
      ];
    },
  },
  {
    name: "a new number needs its own code, signs out other phones, and can't be someone else's",
    run: async () => {
      const t = setUp();
      const other = (await t.signIn()).token;
      const { token } = await t.signIn();
      await t.signIn("5555550199");
      const NEW = "5555550144";
      const move = async (phone: string, by = token) => {
        await t.ask("POST", "code", { phone });
        return (await t.ask("POST", "phone", { phone, code: t.lastCode() }, by)).status;
      };
      const taken = await move("5555550199");
      const signedOut = await move(NEW, "x".repeat(22));
      const guessed = (await t.ask("POST", "phone", { phone: NEW, code: t.wrong() }, token)).status;
      const moved = await move(NEW);
      return [
        [[taken, signedOut, guessed, moved], [409, 401, 400, 200]],
        [(await t.ask("GET", "account", undefined, token)).person?.phone, NEW],
        [(await t.ask("GET", "account", undefined, other)).status, 401],
        [t.count("SELECT COUNT(*) FROM users"), 2],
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
