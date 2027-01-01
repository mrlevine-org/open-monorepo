// Checks Canvas: the "canvas" text and its link (picker, login, back), and the daily pull. No AI, fake sends and a
// fake Canvas only.
//   npm run test:connect

import { AiDown, handleIncoming } from "../../src/core/handleIncoming.ts";
import { SLOW_TEXT, sweepPendingTexts } from "../../src/core/pending.ts";
import type { Action } from "../../src/core/actions.ts";
import type { Interpreter } from "../../src/core/interpreter.ts";
import type { Output } from "../../src/core/output.ts";
import { decrypt, encrypt } from "../../src/core/crypto.ts";
import { buildDigest, type Pull } from "../../src/core/digest.ts";
import { matchHidden } from "../../src/core/hiding.ts";
import { isBlockedCode } from "../../src/core/blocked.ts";
import { parkPage } from "../../src/park.ts";
import { reportDue } from "../../src/parkData.ts";
import { FEATURES, INVITE_TIP } from "../../src/core/tips.ts";
import { localDate } from "../../src/core/schedule.ts";
import { localToUtc, toLocal } from "../../src/core/time.ts";
import { sendDueReminders } from "../../src/core/reminders.ts";
import * as store from "../../src/core/store.ts";
import type { StoredEvent } from "../../src/core/store.ts";
import { digestText, EMPTY_LIST_TEXT, howToText, openerChangeText, quietText } from "../../src/core/format.ts";
import { canvasConnect, canvasPage } from "../../src/integrations/canvas/connect.ts";
import { env } from "cloudflare:workers";
import { canvasPull } from "../../src/integrations/canvas/pull.ts";
import { textOnlyPage } from "../../src/textOnly.ts";
import { invitePage, inviteTexts, joinWord } from "../../src/invite.ts";
import { classTitle, newSettingsLink, settingsPage, settingsUrl } from "../../src/settings.ts";
import { fakeD1 } from "../digest/fakeD1.ts";
import { scoop } from "../../src/scoop.ts";
import { NUDGE, queueCanvasNudges } from "../../src/integrations/canvas/nudge.ts";
import { workersAiInterpreter } from "../../src/integrations/workers-ai/interpreter.ts";
import { colonTimes, formatDayForUser, formatForUser } from "../../src/core/time.ts";
import { MORE_EACH_DAY_TIP } from "../../src/core/tips.ts";
import { GREETING_WORDS, shortWords } from "../../src/core/preferences.ts";

const NOW = new Date();
const HOUR = 60 * 60_000;

// Texts "body" from a test number and returns the reply. The AI fails the test if it's ever asked.
async function text(fake: ReturnType<typeof fakeD1>, body: string): Promise<string> {
  const sent: string[] = [];
  const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
  const interpreter: Interpreter = { name: "none", interpret: async () => ({ actions: [], chitChat: false, aiResponse: "AI was asked" }) };
  await handleIncoming({ input: "Test", from: "+15550000000", body }, { db: fake.db, interpreter, output, connects: [canvasConnect], settingsUrl, invite: (userId) => inviteTexts(fake.db, userId), joinWord: (code) => joinWord(fake.db, code) });
  return sent.join("\n");
}

// Texts "body" from the connected student (see connected) and returns the reply, with the AI's answer set to `actions`.
async function textActions(fake: ReturnType<typeof fakeD1>, body: string, actions: Action[], pulls: Pull[] = []): Promise<string> {
  const sent: string[] = [];
  const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
  const interpreter: Interpreter = { name: "scripted", interpret: async () => ({ actions }) };
  await handleIncoming({ input: "Test", from: "+15550000001", body }, { db: fake.db, interpreter, output, connects: [canvasConnect], pulls, settingsUrl, invite: (userId) => inviteTexts(fake.db, userId), joinWord: (code) => joinWord(fake.db, code) });
  return sent.join("\n");
}

// Texts "body" from `from`, with the AI reading it as chit-chat, and returns the reply ("" for none).
async function chat(fake: ReturnType<typeof fakeD1>, body: string, from = "+15550000000"): Promise<string> {
  const sent: string[] = [];
  const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
  const interpreter: Interpreter = { name: "chit-chat", interpret: async () => ({ actions: [], chitChat: true }) };
  await handleIncoming({ input: "Test", from, body }, { db: fake.db, interpreter, output, connects: [canvasConnect], settingsUrl, invite: (userId) => inviteTexts(fake.db, userId), joinWord: (code) => joinWord(fake.db, code) });
  return sent.join("\n");
}

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
// Texts MyTextMate sends on its own (like "Canvas is connected"), from every visit.
const notices: string[] = [];
const outputs: Record<string, Output> = { Test: { name: "Test", send: async (_address, body) => (notices.push(body), { id: "notice" }) } };

const visit = (fake: ReturnType<typeof fakeD1>, path: string, now = NOW, pull = async () => {}) =>
  canvasPage(new Request(`https://app.mytextmate.com${path}`), { db: fake.db, now, clientSecret: "secret", connectionsKey: KEY, outputs, pull });

// A connected student (user "student", at our partner school) whose saved access token expires at `expiresAt`.
async function connected(fake: ReturnType<typeof fakeD1>, expiresAt: Date) {
  fake.sqlite.exec(`
    INSERT INTO users (id) VALUES ('student');
    INSERT INTO contacts (userId, output, address) VALUES ('student', 'Test', '+15550000001');
  `);
  await store.saveConnection(fake.db, {
    userId: "student",
    input: "canvas",
    domain: "rvsu.instructure.com",
    accountId: "42",
    accessToken: await encrypt(KEY, "old-access"),
    refreshToken: await encrypt(KEY, "the-refresh"),
    expiresAt: expiresAt.toISOString(),
  });
}

// Canvas's API, faked by path. Keeps each request's path, the token it carried, and a form body if it had one. Like
// the real one, its API refuses a request with no User-Agent (2026-10-30).
function fakeCanvasApi(planner: () => unknown[], extra: Record<string, () => Response> = {}) {
  const asked: { path: string; token: string | null; userAgent: string | null; body?: URLSearchParams }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const { pathname, hostname } = new URL(url);
    const body = init.body instanceof URLSearchParams ? init.body : undefined;
    const userAgent = new Headers(init.headers).get("User-Agent");
    asked.push({ path: `${hostname}${pathname}`, token: new Headers(init.headers).get("Authorization"), userAgent, body });
    if (extra[pathname]) return extra[pathname]();
    if (pathname.startsWith("/api/") && !userAgent) return new Response("<html><title>Not Authorized</title></html>", { status: 403 });
    if (pathname === "/login/oauth2/token") return Response.json({ access_token: "new-access", expires_in: 3600 });
    if (pathname === "/api/v1/courses") return Response.json([{ id: 7, name: "Composition I", course_code: "ENC1101" }]);
    if (pathname === "/api/v1/users/self/groups") return Response.json([{ id: 30, name: "Bio Study Group" }]);
    if (pathname === "/api/v1/planner/items") return Response.json(planner());
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return asked;
}

const inDays = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString();
const PLANNER = [
  { plannable_id: 1, plannable_type: "assignment", plannable_date: inDays(1), course_id: 7, plannable: { title: "Essay 2" }, submissions: { submitted: false } },
  { plannable_id: 2, plannable_type: "quiz", plannable_date: inDays(2), course_id: 7, plannable: { title: "Quiz 4" }, submissions: { submitted: true } },
  { plannable_id: 3, plannable_type: "announcement", plannable_date: inDays(1), course_id: 7, plannable: { title: "Welcome" } },
  { plannable_id: 4, plannable_type: "calendar_event", plannable_date: inDays(3), plannable: { title: "Club fair", all_day: true } },
  { plannable_id: 5, plannable_type: "assignment", plannable_date: inDays(4), course_id: 7, plannable: { title: "Lab 3" }, submissions: { submitted: false, excused: true } },
];
const pull = canvasPull({ clientSecret: "secret", connectionsKey: KEY }, outputs);
// An all-day Canvas event is saved at 23:59 on its day, like a texted one.
const clubFair = (fake: ReturnType<typeof fakeD1>) =>
  (fake.sqlite.prepare("SELECT dateTime FROM events WHERE externalId = 'calendar_event:4'").get() as { dateTime: string }).dateTime;
const pulledRows = (fake: ReturnType<typeof fakeD1>) =>
  fake.sqlite.prepare("SELECT externalId, title, course, done, allDay, input FROM events ORDER BY externalId").all() as Record<string, unknown>[];

// Canvas's token endpoint, faked: answers each request with `answer` and keeps what was asked.
function fakeCanvas(answer: () => Response) {
  const asked: { url: string; body: URLSearchParams }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    asked.push({ url, body: init.body as URLSearchParams });
    return answer();
  }) as typeof fetch;
  return asked;
}
const TOKENS = { access_token: "access-123", refresh_token: "refresh-456", expires_in: 3600, user: { id: 42, name: "Test" } };
const tokenOf = (reply: string) => reply.match(/\/canvas\/([A-Za-z0-9_-]{22})(?=$|\s)/)?.[1] ?? "";

const settingsTokenOf = (reply: string) => reply.match(/\/open\/([A-Za-z0-9_-]{22})$/)?.[1] ?? "";
const settingsVisit = async (fake: ReturnType<typeof fakeD1>, path: string, now = NOW) => {
  const response = await settingsPage(new Request(`https://app.mytextmate.com${path}`), { db: fake.db, now });
  return response && { status: response.status, html: await response.text(), headers: response.headers };
};
// Sends the settings form, with `days` checked and any `boxes` ([name, value], like ["classes", "7"]), from the page
// itself unless `origin` says otherwise.
const settingsPost = async (
  fake: ReturnType<typeof fakeD1>,
  path: string,
  fields: Record<string, string>,
  days: number[],
  origin = "https://app.mytextmate.com",
  { boxes = [], pull }: { boxes?: [string, string][]; pull?: Pull } = {},
) => {
  const body = new URLSearchParams(fields);
  for (const day of days) body.append("days", String(day));
  for (const [name, value] of boxes) body.append(name, value);
  const request = new Request(`https://app.mytextmate.com${path}`, { method: "POST", body, headers: { Origin: origin } });
  return (await settingsPage(request, { db: fake.db, now: NOW, pull }))!;
};
// Every kind of item checked, as the page shows them to a student who hid none.
const ALL_TYPES: [string, string][] = ["assignment", "quiz", "discussion_topic", "wiki_page", "assessment_request", "calendar_event", "planner_note"].map((type) => ["types", type]);
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const FORM = { sendTime: "08:00", timeZone: "America/New_York", greeting: "", name: "", maxItems: "6", lookAheadDays: "7" };

const cases: { name: string; run: () => Promise<string | undefined> }[] = [
  {
    // Reflect 2026-11-16: "what assignments do I have due" got "All clear" from someone whose Canvas wasn't connected.
    name: 'asking for the list with nothing saved and no working Canvas says how to fill it, not "All clear"',
    async run() {
      const ask = (fake: ReturnType<typeof fakeD1>) => textActions(fake, "what's due", [{ type: "readEvents" }]);
      const broken = fakeD1();
      await connected(broken, new Date(NOW.getTime() + HOUR));
      broken.sqlite.prepare("UPDATE connections SET brokenAt = ? WHERE userId = 'student'").run(NOW.toISOString());
      const empty = await ask(broken);
      // Something saved far ahead still gets its "Next up".
      broken.sqlite.prepare("INSERT INTO events (id, userId, title, dateTime, input) VALUES ('trip', 'student', 'Trip', ?, 'Bandwidth')").run(new Date(NOW.getTime() + 20 * 86_400_000).toISOString());
      const later = await ask(broken);
      // A working Canvas with nothing due is a real all-clear.
      const working = fakeD1();
      await connected(working, new Date(NOW.getTime() + HOUR));
      const clear = await ask(working);
      const ok = empty === EMPTY_LIST_TEXT && later.includes("Next up") && clear.startsWith("All clear");
      return ok ? undefined : JSON.stringify({ empty, later, clear });
    },
  },
  {
    // Reflect 2026-11-16: the follow-up went to 3 students whose picked school hasn't turned the key on (a lead), where a
    // new link can't help. A student whose login at a key-on school didn't finish still gets it.
    name: "the Canvas follow-up skips a student whose picked school has the key off",
    async run() {
      const fake = fakeD1();
      const at = new Date("2026-11-16T17:00:00Z"); // noon Eastern, inside 9 AM to 9 PM
      const linkAt = new Date(at.getTime() - 2 * HOUR).toISOString();
      for (const [id, domain] of [["keyOn", "rvsu.instructure.com"], ["keyOff", "nsu.instructure.com"]]) {
        fake.sqlite.prepare("INSERT INTO users (id) VALUES (?)").run(id);
        fake.sqlite.prepare("INSERT INTO contacts (userId, output, address) VALUES (?, 'Bandwidth', ?)").run(id, `+1555000${id.length}${id === "keyOn" ? 1 : 2}`);
        fake.sqlite.prepare("INSERT INTO links (tokenHash, userId, purpose, domain, expiresAt, createdAt) VALUES (?, ?, 'canvas', ?, ?, ?)").run(`hash-${id}`, id, domain, at.toISOString(), linkAt);
      }
      fake.sqlite.prepare("INSERT INTO leads (userId, domain, name) VALUES ('keyOff', 'nsu.instructure.com', 'Nova Southeastern University')").run();
      await queueCanvasNudges(fake.db, at);
      const nudged = (fake.sqlite.prepare("SELECT userId FROM messages WHERE kind = 'nudge' AND body = ? ORDER BY userId").all(NUDGE) as { userId: string }[]).map((row) => row.userId);
      return JSON.stringify(nudged) === JSON.stringify(["keyOn"]) ? undefined : JSON.stringify({ nudged });
    },
  },
  {
    // Re-engagement slice 2 (2026-11-14): an old-app sign-up comes in as a new user with the approved welcome for their
    // Canvas login; a number already here, or one that opted out, is left alone.
    name: "the scoop brings in an old-app sign-up with the welcome for their Canvas login, and leaves known and opted-out numbers alone",
    async run() {
      const fake = fakeD1();
      const secrets = { connectionsKey: KEY, canvasClientSecret: "secret" };
      const signUp = (phone: string, extra: Record<string, unknown> = {}) => ({ id: phone, createTime: "2026-11-15T00:00:00Z", phone, ...extra });
      fake.sqlite.exec("INSERT INTO users (id) VALUES ('here'); INSERT INTO contacts (userId, output, address) VALUES ('here', 'Bandwidth', '+15550000009')");
      const plain = await scoop(fake.db, secrets, signUp("+15550000001", { runTime: 7 }), NOW);
      fakeCanvas(() => Response.json(TOKENS));
      const working = await scoop(fake.db, secrets, signUp("+15550000002", { canvasDomain: "https://fau.instructure.com", canvasRefreshToken: "r", canvasToken: "a" }), NOW);
      fakeCanvas(() => Response.json({ error: "invalid_grant" }, { status: 400 }));
      const dead = await scoop(fake.db, secrets, signUp("+15550000003", { canvasDomain: "https://ucf.instructure.com", canvasRefreshToken: "r", canvasToken: "a" }), NOW);
      const known = await scoop(fake.db, secrets, signUp("+15550000009"), NOW);
      const stopped = await scoop(fake.db, secrets, signUp("+15550000004", { textsPaused: true }), NOW);
      const again = await scoop(fake.db, secrets, signUp("+15550000001"), NOW);
      // Re-engagement slice 5 (2026-11-16): a Firebase sign-in with no Firestore account gets the welcome that asks for CANVAS.
      const signIn = await scoop(fake.db, secrets, signUp("+15550000005", { signInOnly: true }), NOW);
      const quiet = (address: string) => (fake.sqlite.prepare("SELECT u.quietKey FROM users AS u JOIN contacts AS c ON c.userId = u.id WHERE c.address = ?").get(address) as { quietKey: string | null }).quietKey;
      const welcome = (address: string) =>
        (fake.sqlite.prepare("SELECT m.body FROM messages AS m JOIN contacts AS c ON c.userId = m.userId WHERE c.address = ? AND m.kind = 'welcome' AND m.status = 'queued'").get(address) as { body: string } | undefined)?.body ?? "";
      const connection = (address: string) =>
        fake.sqlite.prepare("SELECT k.domain, k.brokenAt IS NOT NULL AS broken, u.quietKey FROM connections AS k JOIN contacts AS c ON c.userId = k.userId JOIN users AS u ON u.id = k.userId WHERE c.address = ?").get(address) as { domain: string; broken: number; quietKey: string | null };
      const users = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
      const ok =
        plain && working && dead && !known && !stopped && !again && signIn && users === 5 &&
        // Mr. Levine's welcome for everyone (2026-11-19): a link, or "because your Canvas is connected" when it works.
        welcome("+15550000005").startsWith("Welcome to MyTextMate! I will automatically text you") && welcome("+15550000005").includes("/canvas/") && quiet("+15550000005") === "clear" &&
        welcome("+15550000001").includes("(yours is 7am)") && welcome("+15550000001").includes("/canvas/") &&
        welcome("+15550000002").includes("because your Canvas is already connected.") && !welcome("+15550000002").includes("/canvas/") && connection("+15550000002").broken === 0 && connection("+15550000002").domain === "fau.instructure.com" &&
        welcome("+15550000003").includes("/canvas/") && connection("+15550000003").broken === 1 && connection("+15550000003").quietKey === "clear" &&
        welcome("+15550000003").endsWith("Msg & data rates may apply. Reply STOP to opt out.");
      return ok ? undefined : JSON.stringify({ plain, working, dead, known, stopped, again, users, w1: welcome("+15550000001"), w2: welcome("+15550000002"), w3: welcome("+15550000003"), w5: welcome("+15550000005") });
    },
  },
  {
    // Settings page slice 1 (planned 2026-11-06).
    name: '"Settings!" gets a 20-hour link without the AI, to a page with the defaults and the next list; a new user gets the welcome first',
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, " Settings! ");
      const row = fake.sqlite.prepare("SELECT actions, aiResponse FROM messages WHERE direction = 'in'").get() as { actions: string; aiResponse: string | null };
      const link = fake.sqlite.prepare("SELECT purpose, expiresAt FROM links").get() as { purpose: string; expiresAt: string };
      const token = settingsTokenOf(reply);
      const first = await settingsVisit(fake, `/settings/${token}`);
      const again = await settingsVisit(fake, `/settings/${token}`); // it only shows things, so it opens again
      const later = await settingsVisit(fake, `/settings/${token}`, new Date(NOW.getTime() + 21 * HOUR));
      const madeUp = await settingsVisit(fake, `/settings/${"x".repeat(22)}`);
      const other = await settingsVisit(fake, "/canvas/abc");
      const html = first?.html ?? "";
      const ok =
        reply.startsWith("Welcome to MyTextMate!") &&
        reply.endsWith(`\nSee your settings and how your next list will look. The link works for 20 hours: https://app.mytextmate.com/open/${token}`) &&
        row.actions === "settings" &&
        !row.aiResponse &&
        link.purpose === "settings" &&
        Math.abs(Date.parse(link.expiresAt) - NOW.getTime() - 20 * HOUR) < 60_000 &&
        first?.status === 200 &&
        html.includes('name="sendTime" value="08:00"') &&
        html.includes('<option value="America/New_York" selected>Eastern Time</option>') &&
        (html.match(/name="days" value="\d" checked/g) ?? []).length === 7 &&
        /<select id="maxItems"[^]*?<option value="6" selected>/.test(html) && // items a day
        html.includes('<option value="7" selected>7</option>') && // days ahead
        html.includes('name="greeting" value=""') &&
        !html.includes("Show class names") &&
        !!fake.sqlite.prepare("SELECT usedAt FROM links WHERE usedAt IS NOT NULL").get() && // opened, for /reflect
        first?.headers.get("Content-Security-Policy")?.includes("form-action 'self'") &&
        html.includes("Good morning, all clear: nothing in the next 7 days.") &&
        first?.headers.get("Referrer-Policy") === "no-referrer" &&
        first?.headers.get("Cache-Control") === "no-store" &&
        again?.status === 200 &&
        later?.status === 404 &&
        later.html.includes("This link has expired") &&
        madeUp?.status === 404 &&
        other === null;
      return ok ? undefined : JSON.stringify({ reply, row, link, first: first?.status, html: html.slice(html.indexOf("<body>")), again: again?.status, later: later?.status, madeUp: madeUp?.status, other });
    },
  },
  {
    name: "the settings page shows a Canvas student's own settings, what's hidden, and their next list with its opener and cap",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      fake.sqlite.exec(`
        UPDATE connections SET courses = '[{"id":7,"code":"ENC1101","name":"Composition I"},{"id":8,"code":"BSC1010","name":"Biology"}]';
        UPDATE users SET name = 'Sam', greeting = 'Yo', sendTime = '17:30', timeZone = 'America/Anchorage', skipDays = '[0,6]', maxItems = 1, showClass = 0,
          muted = '{"classes":[8],"types":["quiz"]}';
        INSERT INTO events (id, userId, title, dateTime, input, course, externalId) VALUES ('essay', 'student', 'Essay 2', '${inDays(4)}', 'canvas', 'ENC1101', 'assignment:1');
        INSERT INTO events (id, userId, title, dateTime, input) VALUES ('dentist', 'student', 'Dentist', '${inDays(5)}', 'Bandwidth');
      `);
      const reply = await textActions(fake, "settings", []);
      const page = await settingsVisit(fake, `/settings/${settingsTokenOf(reply)}`);
      const html = page?.html ?? "";
      const ok =
        reply.startsWith("See your settings") &&
        html.includes('name="sendTime" value="17:30"') &&
        html.includes('<option value="America/Anchorage" selected>Alaska Time</option>') &&
        html.includes('name="days" value="0">') &&
        html.includes('name="days" value="1" checked>') &&
        html.includes('name="days" value="6">') &&
        html.includes('name="greeting" value="Yo"') &&
        html.includes('name="name" value="Sam"') &&
        html.includes('<option value="1" selected>1</option>') &&
        html.includes('name="showClass"> Show class names') &&
        html.includes('name="classes" value="7" checked> <span>ENC1101<small>Composition I</small></span>') &&
        html.includes('name="classes" value="8"> <span>BSC1010') && // hidden, so unchecked
        html.includes('name="types" value="quiz"> <span>Quizzes') &&
        html.includes('name="types" value="assignment" checked>') &&
        html.includes("Yo Sam, here&#39;s your next 7 days:") &&
        html.includes("Essay 2\n\n+1 more.") &&
        !html.includes("Essay 2 (ENC1101)") &&
        !html.includes("Tip:");
      return ok ? undefined : html;
    },
  },
  {
    name: "the settings page of someone who texted STOP says their texts are off",
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, "settings");
      fake.sqlite.exec("UPDATE users SET optedOut = 1");
      const page = await settingsVisit(fake, `/settings/${settingsTokenOf(reply)}`);
      return page?.html.includes("Your texts are off") ? undefined : page?.html;
    },
  },
  {
    // Settings page slice 2 (2026-11-10): saved by the same rules as by text, only what changed.
    name: "saving the settings page stores only what changed, logs it, marks the feature used, and comes back saying Saved",
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, "settings");
      const path = `/settings/${settingsTokenOf(reply)}`;
      const form = { sendTime: "08:00", timeZone: "America/New_York", greeting: "", name: " sam! ", maxItems: "6", lookAheadDays: "14" };
      const response = await settingsPost(fake, path, form, [0, 1, 2, 3, 4, 5]);
      const user = fake.sqlite.prepare("SELECT sendTime, timeZone, skipDays, greeting, name, maxItems, lookAheadDays, featuresUsed FROM users").get() as Record<string, unknown>;
      const log = fake.sqlite.prepare("SELECT body, actions, channel FROM messages WHERE kind = 'settings'").get() as { body: string; actions: string; channel: string };
      const after = await settingsVisit(fake, `${path}?saved=1`);
      const ok =
        response.status === 303 &&
        response.headers.get("Location") === `${path}?saved=1` &&
        user.sendTime === null && // unchanged, so it keeps following the default
        user.timeZone === null &&
        user.maxItems === null &&
        user.greeting === null &&
        user.skipDays === "[6]" &&
        user.name === "sam" &&
        user.lookAheadDays === 14 &&
        JSON.parse(user.featuresUsed as string).includes("schedule") &&
        JSON.parse(user.featuresUsed as string).includes("name") &&
        log.actions === "updateUser" &&
        log.channel === "web" &&
        JSON.parse(log.body).lookAheadDays === 14 &&
        !!after?.html.includes('role="status">Saved.') &&
        !!after?.html.includes("<title>Saved - Your MyTextMate settings</title>") &&
        !!after?.html.includes("Good morning sam, all clear: nothing in the next 14 days.");
      return ok ? undefined : JSON.stringify({ status: response.status, user, log, html: after?.html.slice(after.html.indexOf("<body>")) });
    },
  },
  {
    // Mr. Levine, 2026-11-20: a time already passed today starts tomorrow (it sent today's list right away).
    name: "a list time already passed today starts tomorrow, and the page says so",
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, "settings");
      const path = `/settings/${settingsTokenOf(reply)}`;
      await settingsPost(fake, path, { sendTime: "00:00", timeZone: "America/New_York", greeting: "", name: "", maxItems: "6", lookAheadDays: "7" }, [0, 1, 2, 3, 4, 5, 6]);
      const { nextSendAt } = fake.sqlite.prepare("SELECT nextSendAt FROM users").get() as { nextSendAt: string };
      const page = await settingsVisit(fake, `${path}?saved=1`);
      const hours = (Date.parse(nextSendAt) - NOW.getTime()) / 3_600_000;
      const ok = hours > 0 && hours <= 24 && !page?.html.includes("<p>Going out now</p>");
      return ok ? undefined : JSON.stringify({ nextSendAt, html: page?.html });
    },
  },
  {
    name: "the settings page refuses a bad greeting, no days and a form from another site, and saves nothing",
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, "settings");
      const path = `/settings/${settingsTokenOf(reply)}`;
      const bad = await settingsPost(fake, path, { sendTime: "09:00", timeZone: "America/New_York", greeting: "yo 2 u", name: "", maxItems: "6", lookAheadDays: "7" }, []);
      const html = await bad.text();
      const foreign = await settingsPost(fake, path, { sendTime: "09:00", timeZone: "America/New_York", greeting: "", name: "", maxItems: "6", lookAheadDays: "7" }, [1], "https://evil.example");
      const user = fake.sqlite.prepare("SELECT sendTime, greeting FROM users").get() as Record<string, unknown>;
      const ok =
        bad.status === 400 &&
        html.includes('role="alert"') &&
        html.includes('<a href="#day0">Days: Pick at least one day.') &&
        html.includes('<a href="#greeting">Greeting: Use up to 5 words') &&
        html.includes('id="greeting-error"') &&
        html.includes('aria-invalid="true" type="text" id="greeting"') &&
        html.includes('name="sendTime" value="09:00"') && // what they sent stays in the form
        foreign.status === 403 &&
        user.sendTime === null &&
        user.greeting === null;
      return ok ? undefined : JSON.stringify({ status: bad.status, foreign: foreign.status, user, html: html.slice(html.indexOf("<body>")) });
    },
  },
  {
    // Autosave (Mr. Levine, 2026-11-10): a field with a problem keeps its saved value, and the others still save.
    name: "an autosave saves the good fields, names the bad one, and sends back the new preview",
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, "settings");
      const path = `/settings/${settingsTokenOf(reply)}`;
      const body = new URLSearchParams({ sendTime: "08:00", timeZone: "America/New_York", greeting: "yo 2 u", name: "", maxItems: "6", lookAheadDays: "10" });
      for (const day of [0, 1, 2, 3, 4, 5, 6]) body.append("days", String(day));
      const response = await settingsPage(
        new Request(`https://app.mytextmate.com${path}`, { method: "POST", body, headers: { Origin: "https://app.mytextmate.com", Accept: "application/json" } }),
        { db: fake.db, now: NOW },
      );
      const answer = (await response!.json()) as { saved: string[]; errors: Record<string, string>; preview: string };
      const user = fake.sqlite.prepare("SELECT greeting, lookAheadDays FROM users").get() as Record<string, unknown>;
      const page = await settingsVisit(fake, path);
      const ok =
        answer.saved.join() === "lookAheadDays" &&
        answer.errors.greeting?.startsWith("Greeting: Use up to 5 words") &&
        answer.preview.includes("all clear: nothing in the next 10 days.") &&
        user.greeting === null &&
        user.lookAheadDays === 10 &&
        !!page?.html.includes('<script nonce="') &&
        !!page?.headers.get("Content-Security-Policy")?.includes("connect-src 'self'");
      return ok ? undefined : JSON.stringify({ answer, user });
    },
  },
  {
    // Reflect 2026-11-12: "Good morning" is saved as none, and leaving it in the field logged a save every time.
    name: "a greeting saved as none (\"Good morning\") is no change on the next save, so it isn't logged again",
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, "settings");
      const path = `/settings/${settingsTokenOf(reply)}`;
      await settingsPost(fake, path, { ...FORM, greeting: "Hi" }, EVERY_DAY);
      await settingsPost(fake, path, { ...FORM, greeting: "Good morning" }, EVERY_DAY);
      await settingsPost(fake, path, { ...FORM, greeting: "Good morning" }, EVERY_DAY);
      await settingsPost(fake, path, { ...FORM, greeting: "Good morning", name: "Sam" }, EVERY_DAY);
      const saves = fake.sqlite.prepare("SELECT body FROM messages WHERE kind = 'settings' ORDER BY rowid").all().map((row) => (row as { body: string }).body);
      const user = fake.sqlite.prepare("SELECT greeting, name FROM users").get() as Record<string, unknown>;
      const ok = saves.join("|") === '{"greeting":"Hi"}|{"greeting":null}|{"name":"Sam"}' && user.greeting === null && user.name === "Sam";
      return ok ? undefined : JSON.stringify({ saves, user });
    },
  },
  {
    name: "a Canvas student can turn class names off on the settings page; the box is left alone without Canvas",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const reply = await textActions(fake, "settings", []);
      const path = `/settings/${settingsTokenOf(reply)}`;
      await settingsPost(fake, path, FORM, EVERY_DAY, undefined, { boxes: ALL_TYPES });
      const { showClass, muted } = fake.sqlite.prepare("SELECT showClass, muted FROM users").get() as { showClass: number | null; muted: string };
      return showClass === 0 && muted === "{}" ? undefined : `showClass ${showClass}, muted ${muted}`;
    },
  },
  {
    // Mr. Levine, 2026-11-10: the line under a class's code is its title, without the code Canvas's name repeats.
    name: "the settings page shows each class's title under its code, without the code repeated",
    async run() {
      const cases: [store.Course, string][] = [
        [{ id: 1, code: "MAC 2233 - CRN 12345 - MWF - 202608", name: "MAC 2233 - CRN 12345 - Elementary Calculus I", label: "MAC 2233" }, "Elementary Calculus I"],
        [{ id: 2, code: "CCJ 4663 - CRN 80000 - TR - 202608", name: "Gender Crime and Justice", label: "CCJ 4663" }, "Gender Crime and Justice"],
        [{ id: 3, code: "Honors College FTIC 2023", name: "Honors College FTIC 2023" }, ""],
        [{ id: 4, code: "BSC6936 020 21265", name: "BSC 6936-020: Biology Seminar" }, "Biology Seminar"],
        [{ id: 5, code: "BSC1010L:", name: "BSC1010L: Biological Principles Mastercourse" }, "Biological Principles Mastercourse"],
        [{ id: 6, code: "ECOS - Communication", name: "ECOS - Communication" }, ""],
        [{ id: 7, code: "Kognito: At-Risk for Faculty & Staff", name: "Kognito: At-Risk for Faculty & Staff" }, ""],
        [{ id: 8, code: "GTA/GRA", name: "GTA/GRA Community & Resources" }, "GTA/GRA Community & Resources"],
      ];
      const wrong = cases.filter(([course, title]) => classTitle(course) !== title).map(([course]) => `${course.name} -> ${classTitle(course)}`);
      return wrong.length ? wrong.join("; ") : undefined;
    },
  },
  {
    // Settings page slice 3 (2026-11-10): the same hiding as "hide" and "show" by text.
    name: "unchecking a class hides it and removes its items; checking a hidden class or kind shows it again with a pull",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      fake.sqlite.exec(`
        UPDATE connections SET courses = '[{"id":7,"code":"ENC1101","name":"Composition I"},{"id":8,"code":"BSC1010","name":"Biology"}]',
          groups = '[{"id":30,"name":"Bio Study Group"}]';
        UPDATE users SET muted = '{"classes":[8,999],"types":["quiz"]}';
        INSERT INTO events (id, userId, title, dateTime, input, course, externalId) VALUES ('essay', 'student', 'Essay 2', '${inDays(2)}', 'canvas', 'ENC1101', 'assignment:1');
      `);
      const reply = await textActions(fake, "settings", []);
      const path = `/settings/${settingsTokenOf(reply)}`;
      let pulls = 0;
      const boxes: [string, string][] = [["classes", "8"], ["groups", "30"], ...ALL_TYPES];
      await settingsPost(fake, path, FORM, EVERY_DAY, undefined, { boxes, pull: async () => void pulls++ });
      const { muted, featuresUsed } = fake.sqlite.prepare("SELECT muted, featuresUsed FROM users").get() as { muted: string; featuresUsed: string };
      const essay = fake.sqlite.prepare("SELECT id FROM events WHERE id = 'essay'").get();
      const log = fake.sqlite.prepare("SELECT body FROM messages WHERE kind = 'settings'").get() as { body: string };
      const ok =
        // 999 is a class the page doesn't list (an old term's), so it stays hidden.
        JSON.stringify(JSON.parse(muted)) === JSON.stringify({ classes: [999, 7] }) &&
        !essay &&
        pulls === 1 &&
        JSON.parse(featuresUsed).includes("hide") &&
        JSON.stringify(JSON.parse(log.body).hid) === JSON.stringify({ classes: [7], groups: [], types: [], items: [] }) &&
        JSON.stringify(JSON.parse(log.body).showed) === JSON.stringify({ classes: [8], groups: [], types: ["quiz"], items: [] });
      return ok ? undefined : JSON.stringify({ muted, essay, pulls, featuresUsed, log });
    },
  },
  {
    name: "a single item the student hid is listed, and checking it brings it back",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      fake.sqlite.exec(`
        UPDATE users SET muted = '{"events":["calendar_event:4"]}';
        INSERT INTO events (id, userId, title, dateTime, input, externalId, hidden) VALUES ('fair', 'student', 'Club fair', '${inDays(3)}', 'canvas', 'calendar_event:4', 1);
      `);
      const reply = await textActions(fake, "settings", []);
      const path = `/settings/${settingsTokenOf(reply)}`;
      const page = await settingsVisit(fake, path);
      await settingsPost(fake, path, FORM, EVERY_DAY, undefined, { boxes: [...ALL_TYPES, ["items", "fair"]] });
      const { muted } = fake.sqlite.prepare("SELECT muted FROM users").get() as { muted: string };
      const { hidden } = fake.sqlite.prepare("SELECT hidden FROM events WHERE id = 'fair'").get() as { hidden: number };
      const ok = !!page?.html.includes("<legend>Items you hid</legend>") && !!page.html.includes('name="items" value="fair">') && muted === "{}" && hidden === 0;
      return ok ? undefined : JSON.stringify({ muted, hidden });
    },
  },
  {
    name: '"Canvas" in any case gets a link, without the AI',
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, "  CANVAS ");
      const row = fake.sqlite.prepare("SELECT actions, aiResponse FROM messages WHERE direction = 'in'").get() as { actions: string; aiResponse: string | null };
      const ok = /^Welcome to MyTextMate! I will automatically text you your assignments every day at a time of your choosing \(default is 8am\) if you click this link to log into your school's Canvas account: https:\/\/app\.mytextmate\.com\/canvas\/[A-Za-z0-9_-]{22}\n\nYou can also text this number to add events or other reminders\. Reply HELP to learn how MyTextMate can lighten your mental load\. Msg & data rates may apply\. Reply STOP to opt out\.$/.test(reply) && row.actions === "connect:canvas" && !row.aiResponse;
      return ok ? undefined : `reply ${JSON.stringify(reply)}, ${JSON.stringify(row)}`;
    },
  },
  {
    // 2 invited students with a working login got a link they didn't need (reflect 2026-11-04).
    // A second "canvas" within the hour still gets a link, to switch accounts (Mr. Levine, 2026-11-04).
    name: '"canvas" with a working connection says it\'s connected, and a second within the hour gets a link; a broken one gets a link',
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const working = await textActions(fake, "Canvas", []);
      const links = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM links").get() as { n: number }).n;
      const action = (fake.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in'").get() as { actions: string }).actions;
      const again = await textActions(fake, "canvas", []);
      // An hour later, a "canvas" starts over.
      fake.sqlite.exec(`UPDATE messages SET createdAt = '${new Date(NOW.getTime() - 2 * HOUR).toISOString()}'`);
      fake.sqlite.exec(`UPDATE links SET expiresAt = '${new Date(NOW.getTime() - 2 * HOUR + 20 * HOUR).toISOString()}'`); // its links too (repeat asks, 2026-11-20)
      const later = await textActions(fake, "canvas", []);
      fake.sqlite.exec(`UPDATE connections SET brokenAt = '${NOW.toISOString()}'`);
      const broken = await textActions(fake, "canvas", []);
      const connectedText = "Canvas is already connected, so your list shows its deadlines as they come up. Reply CANVAS again to connect a different account.";
      const ok =
        working === connectedText &&
        links === 0 &&
        action === "connected:canvas" &&
        again.startsWith("Connect Canvas here.") &&
        later === connectedText &&
        broken.startsWith("Connect Canvas here.");
      return ok ? undefined : JSON.stringify({ working, links, action, again, later, broken });
    },
  },
  {
    // "did it connect", right after a link, got silence (reflect 2026-11-04): the AI read it as chit-chat.
    name: "a question about connecting gets the status; other chit-chat still gets no reply",
    async run() {
      const fake = fakeD1();
      await text(fake, "canvas");
      const notYet = await chat(fake, "did it connect");
      const userId = (fake.sqlite.prepare("SELECT id FROM users").get() as { id: string }).id;
      await store.saveConnection(fake.db, { userId, input: "canvas", domain: "rvsu.instructure.com", accountId: "1", accessToken: "a", refreshToken: null, expiresAt: null });
      const yes = await chat(fake, "Did the link work?");
      const lol = await chat(fake, "lol");
      // Over an hour after the link, only a text naming Canvas counts.
      fake.sqlite.exec(`UPDATE links SET createdAt = '${new Date(NOW.getTime() - 2 * HOUR).toISOString()}'`);
      const later = await chat(fake, "did it work");
      fake.sqlite.exec(`UPDATE connections SET brokenAt = '${NOW.toISOString()}'`);
      const named = await chat(fake, "is my canvas working");
      const ok =
        notYet === "Not yet. Open the link I sent and log in to Canvas, or reply CANVAS for a new link." &&
        yes === "Yes, Canvas is connected, so your list shows its deadlines as they come up." &&
        lol === "" &&
        later === "" &&
        named === "Canvas isn't connected right now. Reply CANVAS for a link to connect it.";
      return ok ? undefined : JSON.stringify({ notYet, yes, lol, later, named });
    },
  },
  {
    // 2 of 3 invited students who replied "Yes" got silence and never came back (decided 2026-11-05).
    name: 'a "yes" right after an invite gets the link; a "yes" after anything else is chit-chat',
    async run() {
      const fake = fakeD1();
      await chat(fake, "hi"); // the user exists before the invite
      const userId = (fake.sqlite.prepare("SELECT id FROM users").get() as { id: string }).id;
      // The welcome an hour ago, the invite half an hour ago, so the "yes" below is the next thing in the thread.
      fake.sqlite.exec(`UPDATE messages SET createdAt = '${new Date(NOW.getTime() - HOUR).toISOString()}'`);
      fake.sqlite.exec(`UPDATE links SET expiresAt = '${new Date(NOW.getTime() - HOUR + 20 * HOUR).toISOString()}'`); // its links too (repeat asks, 2026-11-20)
      fake.sqlite
        .prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES ('inv', ?, 'out', 'invite', 'Test', ?, 'sent', ?)")
        .run(userId, "Hi from MyTextMate! Want your RVSU deadlines texted again? Reply CANVAS for a link to reconnect. Reply STOP to opt out.", new Date(NOW.getTime() - HOUR / 2).toISOString());
      const yes = await chat(fake, "Yes ");
      const again = await chat(fake, "yes"); // the link reply came after the invite
      const ok = yes.startsWith("Connect Canvas here. The link works for 20 hours:") && again === "";
      return ok ? undefined : JSON.stringify({ yes, again });
    },
  },
  {
    // The old app's sign-ups get a welcome that asks for CANVAS (re-engagement slice 4, Mr. Levine, 2026-11-15), and
    // students answer the question, not the instructions. A welcome that only mentions Canvas asks nothing.
    name: 'a "yes" after a welcome that says "Reply CANVAS" gets the link; after "Your Canvas is connected" it is chit-chat',
    async run() {
      const yesAfter = async (welcome: string) => {
        const fake = fakeD1();
        await chat(fake, "hi");
        const userId = (fake.sqlite.prepare("SELECT id FROM users").get() as { id: string }).id;
        fake.sqlite.exec(`UPDATE messages SET createdAt = '${new Date(NOW.getTime() - HOUR).toISOString()}'`);
      fake.sqlite.exec(`UPDATE links SET expiresAt = '${new Date(NOW.getTime() - HOUR + 20 * HOUR).toISOString()}'`); // its links too (repeat asks, 2026-11-20)
        fake.sqlite
          .prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES ('w', ?, 'out', 'welcome', 'Test', ?, 'sent', ?)")
          .run(userId, welcome, new Date(NOW.getTime() - HOUR / 2).toISOString());
        return chat(fake, "ok");
      };
      const asks = await yesAfter(
        `Hi! I'm MyTextMate. Sorry for the slow hello since you signed up in our app. Want your Canvas deadlines texted to you each morning? Reply CANVAS to connect your classes, or text me anything to remember ("dentist tues 3pm"). Msg & data rates may apply. Reply HELP for help, STOP to opt out.`,
      );
      // Old-app welcomes as sent before 2026-11-19, still in some threads.
      const connected = await yesAfter(`Hi! I'm MyTextMate. Thanks for signing up! Your Canvas is connected, so I'll text you your deadlines every day at 8:00 AM. Text me anything else to remember ("dentist tues 3pm"). Msg & data rates may apply. Reply HELP for help, STOP to opt out.`);
      const signIn = await yesAfter(`Hi! I'm MyTextMate. Thanks for signing up! Want your Canvas deadlines texted to you each morning? Reply CANVAS to connect your classes, or text me anything to remember ("dentist tues 3pm"). Msg & data rates may apply. Reply HELP for help, STOP to opt out.`); // re-engagement slice 5
      const ok = asks.startsWith("Connect Canvas here. The link works for 20 hours:") && signIn.startsWith("Connect Canvas here.") && connected === "";
      return ok ? undefined : JSON.stringify({ asks, signIn, connected });
    },
  },
  {
    // Not Canvas: "here's your next 1 days:" opened 2 partner-school lists a day (decided 2026-11-05).
    name: 'a 1-day look-ahead reads "your day" and "today", never "1 days"',
    async run() {
      const event = { id: "e", title: "Lab 3", dateTime: new Date(NOW.getTime() + HOUR).toISOString() } as StoredEvent;
      const texts = [
        digestText({ upcoming: [event], todos: [], timeZone: "America/New_York", days: 1, now: NOW, hello: "Hi Sam" }),
        digestText({ upcoming: [event], todos: [], timeZone: "America/New_York", days: 1, now: NOW }),
        quietText(undefined, 1, "America/New_York", true, "Hi Sam"),
        openerChangeText("Hi Sam", "Yo Sam", 1),
      ];
      const ok =
        texts[0].startsWith("Hi Sam, here's your day:") &&
        texts[1].startsWith("Your day:") &&
        texts[2].toLowerCase().includes("all clear: nothing today.") &&
        texts[3] === `Your lists will start: "Yo Sam, here's your day:" (was "Hi Sam")` &&
        !texts.some((text) => text.includes("1 days"));
      return ok ? undefined : JSON.stringify(texts);
    },
  },
  {
    // Not Canvas, but this file has the reply harness. A new user's row holds no cap or class setting, so they follow the
    // defaults in code, which can change (Mr. Levine, 2026-10-30).
    name: "a new user's row stores no settings, so they follow the defaults in code",
    async run() {
      const fake = fakeD1();
      await text(fake, "canvas");
      const row = fake.sqlite.prepare("SELECT sendTime, timeZone, lookAheadDays, skipDays, maxItems, showClass, greeting, name FROM users").get() as Record<string, unknown>;
      const user = (await store.findUser(fake.db, (fake.sqlite.prepare("SELECT id FROM users").get() as { id: string }).id))!;
      const ok =
        Object.values(row).every((value) => value === null) &&
        user.sendTime === "08:00" && user.timeZone === "America/New_York" && user.lookAheadDays === 7 && JSON.stringify(user.skipDays) === "[]";
      return ok ? undefined : `${JSON.stringify(row)} ${JSON.stringify(user)}`;
    },
  },
  {
    // Canvas first (Mr. Levine, 2026-11-19): every first text gets the welcome with the person's own Canvas link.
    name: "a first hello gets the welcome with its own Canvas link",
    async run() {
      const fake = fakeD1();
      const hello = await chat(fake, "Hi");
      const ok = hello.startsWith("Welcome to MyTextMate! I will automatically text you") && tokenOf(hello) !== "";
      return ok ? undefined : hello;
    },
  },
  {
    name: "a new user gets the welcome first",
    async run() {
      const reply = await text(fakeD1(), "canvas");
      return reply.startsWith("Welcome to MyTextMate! I will automatically text you") && reply.includes("Msg & data rates may apply. Reply STOP to opt out.") ? undefined : reply;
    },
  },
  {
    // The website's sign-up button texts START (2026-11-05): new people get the welcome, people who texted STOP get
    // "Welcome back" and their texts again.
    name: "START from someone new gets the welcome; START after STOP gets \"Welcome back\"",
    async run() {
      const fresh = await text(fakeD1(), "START");
      const fake = fakeD1();
      await text(fake, "hi");
      await text(fake, "STOP");
      const back = await text(fake, "start");
      const optedOut = (fake.sqlite.prepare("SELECT optedOut FROM users").get() as { optedOut: number }).optedOut;
      const ok = fresh.startsWith("Welcome to MyTextMate!") && fresh.endsWith("Msg & data rates may apply. Reply STOP to opt out.") && back.startsWith("Welcome back!") && optedOut === 0;
      return ok ? undefined : JSON.stringify({ fresh, back, optedOut });
    },
  },
  {
    // Re-engagement slice 1 (2026-11-14): legacy accounts imported quietly have never been texted by MyTextMate, so their
    // first text gets the welcome, with the opt-in disclosures. A moved student (no importedAt) still doesn't.
    name: "an imported legacy account's first text gets the welcome, its second doesn't, and a moved student's never does",
    async run() {
      const fake = fakeD1();
      const add = (id: string, address: string, importedAt: string | null) => {
        fake.sqlite.prepare("INSERT INTO users (id, importedAt, tipsHeld) VALUES (?, ?, ?)").run(id, importedAt, importedAt ? 0 : 1);
        fake.sqlite.prepare("INSERT INTO contacts (userId, output, address) VALUES (?, 'Test', ?)").run(id, address);
      };
      add("imported", "+15550000000", NOW.toISOString());
      add("moved", "+15550000002", null);
      const first = await text(fake, "hi");
      const second = await text(fake, "START");
      const moved = await chat(fake, "hi", "+15550000002");
      const ok = first.startsWith("Welcome to MyTextMate!") && first.endsWith("STOP to opt out.") && !second.startsWith("Welcome to MyTextMate!") && !moved.startsWith("Welcome to MyTextMate!");
      return ok ? undefined : JSON.stringify({ first, second, moved });
    },
  },
  {
    // Reflect 2026-11-12: "SYOP" got silence. A one-letter STOP typo asks, without the AI, and changes nothing.
    name: "a one-word STOP typo gets \"Did you mean STOP?\" and stays opted in; a real word near it doesn't",
    async run() {
      const fake = fakeD1();
      await text(fake, "hi");
      const typo = await text(fake, "SYOP");
      const swapped = await text(fake, "stpo.");
      const optedOut = (fake.sqlite.prepare("SELECT optedOut FROM users").get() as { optedOut: number }).optedOut;
      const row = fake.sqlite.prepare("SELECT actions, aiResponse FROM messages WHERE body = 'SYOP'").get() as Record<string, unknown>;
      const word = await text(fakeD1(), "Shop");
      const ok =
        typo === "Did you mean STOP? Reply STOP to opt out." &&
        swapped === typo &&
        optedOut === 0 &&
        row.actions === "stopTypo" &&
        row.aiResponse === null &&
        !word.includes("Did you mean STOP");
      return ok ? undefined : JSON.stringify({ typo, swapped, optedOut, row, word });
    },
  },
  {
    name: "the database keeps a hash, never the token",
    async run() {
      const fake = fakeD1();
      const token = tokenOf(await text(fake, "canvas"));
      const row = fake.sqlite.prepare("SELECT tokenHash FROM links").get() as { tokenHash: string };
      return token && row.tokenHash.length === 64 && !row.tokenHash.includes(token) ? undefined : JSON.stringify(row);
    },
  },
  {
    name: "the link opens the picker, and picking a school goes to its Canvas login",
    async run() {
      const fake = fakeD1();
      const token = tokenOf(await text(fake, "canvas"));
      const picker = await visit(fake, `/canvas/${token}`);
      const go = await visit(fake, `/canvas/${token}/go?domain=rvsu.instructure.com`);
      const login = new URL(go?.headers.get("Location") ?? "https://none");
      const domain = (fake.sqlite.prepare("SELECT domain FROM links").get() as { domain: string }).domain;
      const ok =
        picker?.status === 200 &&
        (await picker.text()).includes("Find your school") &&
        picker.headers.get("Referrer-Policy") === "no-referrer" &&
        go?.status === 302 &&
        login.origin === "https://rvsu.instructure.com" &&
        login.pathname === "/login/oauth2/auth" &&
        login.searchParams.get("redirect_uri") === "https://app.mytextmate.com" &&
        login.searchParams.get("state") === token &&
        login.searchParams.get("scope")?.includes("url:GET|/api/v1/planner/items") &&
        domain === "rvsu.instructure.com";
      return ok ? undefined : `picker ${picker?.status}, go ${go?.status} ${login}, domain ${domain}`;
    },
  },
  {
    // An invited student searched 4 times without picking a school (2026-11-03): a student with an earlier connection,
    // even a dead one, gets their school as one tap, named from code, with the search for a different one.
    name: "a student with an earlier connection gets their school as a button; a new student gets RVSU's, with the search below",
    async run() {
      const known = fakeD1();
      await connected(known, new Date(NOW.getTime() + HOUR));
      known.sqlite.exec("UPDATE connections SET brokenAt = '2026-11-02T14:18:45.000Z'");
      const token = tokenOf(await textActions(known, "canvas", []));
      const page = (await (await visit(known, `/canvas/${token}`))?.text()) ?? "";
      const other = fakeD1();
      await connected(other, new Date(NOW.getTime() + HOUR));
      other.sqlite.exec("UPDATE connections SET domain = 'ucf.instructure.com', brokenAt = '2026-11-02T14:18:45.000Z'");
      const otherPage = (await (await visit(other, `/canvas/${tokenOf(await textActions(other, "canvas", []))}`))?.text()) ?? "";
      const fresh = fakeD1();
      const freshPage = (await (await visit(fresh, `/canvas/${tokenOf(await text(fresh, "canvas"))}`))?.text()) ?? "";
      const ok =
        page.includes(`href="/canvas/${token}/go?domain=rvsu.instructure.com&#38;name=rvsu.instructure.com">Continue with rvsu.instructure.com</a>`) &&
        page.includes("Find your school") && !page.includes(" autofocus") &&
        otherPage.includes("Continue with ucf.instructure.com") &&
        freshPage.includes("Continue with rvsu.instructure.com") && freshPage.includes("Different school? Find it here.") && !freshPage.includes(" autofocus");
      return ok ? undefined : JSON.stringify({ page: page.slice(page.indexOf("<h1>"), page.indexOf("<ul")), otherPage: otherPage.includes("Continue with"), freshPage: freshPage.includes("Continue with") });
    },
  },
  {
    // A Canvas announcement tells partner-school students to text the school's name (decided 2026-11-03): it gets the link, without the AI,
    // with the school as the one-tap button even for a brand-new student. Only the word alone counts.
    name: '"RVSU" alone gets the Canvas link with RVSU as one tap; a longer text is left to the AI',
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, " RVSU! ");
      const token = tokenOf(reply);
      const domain = (fake.sqlite.prepare("SELECT domain FROM links").get() as { domain: string | null }).domain;
      const page = (await (await visit(fake, `/canvas/${token}`))?.text()) ?? "";
      const other = fakeD1();
      await text(other, "rvsu game friday");
      const actions = (other.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in'").get() as { actions: string }).actions;
      const ok =
        reply.startsWith("Welcome to MyTextMate! I will automatically text you") && reply.includes("Canvas account: https://app.mytextmate.com/canvas/") &&
        domain === "rvsu.instructure.com" && page.includes(">Continue with rvsu.instructure.com</a>") && !actions.startsWith("connect");
      return ok ? undefined : JSON.stringify({ reply, domain, button: page.includes("Continue with"), actions });
    },
  },
  {
    // A college that signed itself up and launched has its own keyword (ADR 0007, 2026-12-31).
    name: "a launched college's keyword opens its own Canvas link, beside our partner school's",
    async run() {
      const settings = env as { PAYING_COLLEGES?: string };
      try {
        settings.PAYING_COLLEGES = '[{"name":"Sample","keyword":"sample","domain":"sample.instructure.com"}]';
        const problems: string[] = [];
        for (const keyword of ["sample", "rvsu"]) {
          const fake = fakeD1();
          const page = (await (await visit(fake, `/canvas/${tokenOf(await text(fake, keyword.toUpperCase()))}`))?.text()) ?? "";
          if (!page.includes(`Continue with ${keyword}.instructure.com`)) problems.push(keyword);
        }
        return problems.join(", ") || undefined;
      } finally {
        delete settings.PAYING_COLLEGES;
      }
    },
  },
  {
    // Someone else's copy has no partner school, and a mistyped secret must never stop texts (2026-12-27).
    name: "with no partner school, or an unreadable one, its keyword is only a text, and CANVAS and START still work",
    async run() {
      const settings = env as { PARTNER_SCHOOL?: string };
      const saved = settings.PARTNER_SCHOOL;
      const problems: string[] = [];
      try {
        for (const value of [undefined, "", "{oops", '{"name":"RVSU"}', "null"]) {
          settings.PARTNER_SCHOOL = value;
          const fake = fakeD1();
          await text(fake, "RVSU");
          const asker = fakeD1();
          const page = (await (await visit(asker, `/canvas/${tokenOf(await text(asker, "canvas"))}`))?.text()) ?? "";
          const start = await chat(fake, "START K7Q2", "+15550000002");
          const actions = (fake.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in' ORDER BY createdAt, rowid LIMIT 1").get() as { actions: string | null }).actions ?? "";
          if (actions.startsWith("connect")) problems.push(`${value}: the keyword got a link`);
          if (!page.includes("Find your school") || page.includes("Continue with")) problems.push(`${value}: picker`);
          if (!start.startsWith("Welcome to MyTextMate!")) problems.push(`${value}: START got ${start.slice(0, 40)}`);
        }
      } finally {
        settings.PARTNER_SCHOOL = saved;
      }
      return problems.join("; ") || undefined;
    },
  },
  {
    // Mr. Levine, 2026-11-20, after a student's typo waited 9 seconds on the AI and they resent the keyword twice, getting 3
    // links in one second: a typo that can only mean the keyword is the keyword (saved as their start, for the park), and a repeat ask
    // within 2 minutes of a link gets nothing.
    name: 'a typo that can only mean RVSU gets the RVSU link and counts as an RVSU start; a repeat ask within 2 minutes gets nothing',
    async run() {
      const fake = fakeD1();
      const reply = await text(fake, "RVSY");
      const user = fake.sqlite.prepare("SELECT source FROM users").get() as { source: string | null };
      const link = fake.sqlite.prepare("SELECT domain FROM links").get() as { domain: string | null };
      const first = (fake.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in'").get() as { actions: string }).actions;
      const repeat = await text(fake, "RVSU");
      const canvasRepeat = await text(fake, "canvas");
      const links = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM links").get() as { n: number }).n;
      const repeats = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM messages WHERE direction = 'in' AND actions = 'repeat:canvas'").get() as { n: number }).n;
      // Later, an ask gets a new link again.
      fake.sqlite.exec(`UPDATE links SET expiresAt = '${new Date(NOW.getTime() - 3 * 60_000 + 20 * HOUR).toISOString()}'`);
      const later = await text(fake, "RVSU");
      // Only an unambiguous typo of a long enough code counts: two letters off, or a real word, goes to the AI.
      const other = fakeD1();
      await text(other, "RVXY");
      const otherActions = (other.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in'").get() as { actions: string }).actions;
      const ok =
        reply.startsWith("Welcome to MyTextMate!") && reply.includes("/canvas/") && user.source === "rvsu" && link.domain === "rvsu.instructure.com" &&
        first.startsWith("connect:canvas") && repeat === "" && canvasRepeat === "" && links === 1 && repeats === 2 &&
        later.startsWith("Connect Canvas here.") && !otherActions.startsWith("connect");
      return ok ? undefined : JSON.stringify({ reply: reply.slice(0, 60), source: user.source, domain: link.domain, first, repeat, canvasRepeat, links, repeats, later: later.slice(0, 40), otherActions });
    },
  },
  {
    // A Canvas login that doesn't come back with its code can leave a student on beta's home page (2026-11-03).
    name: "the text-only page says what happened when a student lands there mid-connect",
    async run() {
      const connecting = await textOnlyPage("+18885551234", { connecting: true }).text();
      const plain = await textOnlyPage("+18885551234").text();
      const ok = connecting.includes("<h1>Connecting Canvas?</h1>") && connecting.includes("it didn't finish") && plain.includes("MyTextMate is all texting now") && !plain.includes("Connecting");
      return ok ? undefined : "wrong heading";
    },
  },
  {
    name: "coming back with a code saves the connection encrypted, texts Connected, and uses up the link",
    async run() {
      const fake = fakeD1();
      const asked = fakeCanvas(() => Response.json(TOKENS));
      notices.length = 0;
      const token = tokenOf(await text(fake, "canvas"));
      await visit(fake, `/canvas/${token}/go?domain=rvsu.instructure.com&name=RVSU`);
      const back = await visit(fake, `/?code=the-code&state=${token}`);
      const again = await visit(fake, `/?code=the-code&state=${token}`);
      const picker = await visit(fake, `/canvas/${token}`);
      const row = fake.sqlite.prepare("SELECT * FROM connections").get() as Record<string, string>;
      const { decrypt } = await import("../../src/core/crypto.ts");
      const notice = fake.sqlite.prepare("SELECT kind, body, actions FROM messages WHERE direction = 'out' AND kind = 'notice'").get() as { body: string; actions: string } | undefined;
      const problems = [
        back?.status === 200 && (await back.text()).includes("Canvas is connected") ? "" : `back ${back?.status}`,
        // The token, then our partner school's Canvas profile for its usage report (2026-11-09).
        asked.length === 2 && asked[0].url === "https://rvsu.instructure.com/login/oauth2/token" && asked[1].url === "https://rvsu.instructure.com/api/v1/users/self/profile" ? "" : `asked ${JSON.stringify(asked.map((a) => a.url))}`,
        asked[0]?.body.get("code") === "the-code" && asked[0]?.body.get("client_secret") === "secret" && asked[0]?.body.get("redirect_uri") === "https://app.mytextmate.com" ? "" : "token request body",
        row?.domain === "rvsu.instructure.com" && row.accountId === "42" && row.input === "canvas" ? "" : `row ${JSON.stringify(row)}`,
        row && !row.accessToken.includes("access-123") && (await decrypt(KEY, row.accessToken)) === "access-123" && (await decrypt(KEY, row.refreshToken)) === "refresh-456" ? "" : "tokens not encrypted right",
        notices.length === 1 && notices[0] === 'Canvas is connected! Your deadlines come every day at 8:00 AM. Want a different time? Text "send my list at 7am".' && notice?.actions === "connected" ? "" : `notices ${JSON.stringify(notices)} ${notice?.actions}`,
        // A second load connects nothing (asked once, above), and says it's connected (2026-11-04).
        (await again?.text())?.includes("You can close this page") && (await picker?.text())?.includes("You can close this page") && notices.length === 1 ? "" : "second load not handled",
      ].filter(Boolean);
      return problems.length ? problems.join("; ") : undefined;
    },
  },
  {
    // Links texted before legacy retired (2026-11-12) are on beta: their login returns there, and its code is swapped
    // with beta's address, the one the login asked for.
    name: "a login started on beta comes back to beta and connects",
    async run() {
      const fake = fakeD1();
      const asked = fakeCanvas(() => Response.json(TOKENS));
      const token = tokenOf(await text(fake, "canvas"));
      const onBeta = (path: string) =>
        canvasPage(new Request(`https://beta.mytextmate.com${path}`), { db: fake.db, now: NOW, clientSecret: "secret", connectionsKey: KEY, outputs, pull: async () => {} });
      const go = await onBeta(`/canvas/${token}/go?domain=rvsu.instructure.com&name=RVSU`);
      const login = new URL(go?.headers.get("Location") ?? "https://none");
      const back = await onBeta(`/?code=the-code&state=${token}`);
      const ok =
        login.searchParams.get("redirect_uri") === "https://beta.mytextmate.com" &&
        (await back?.text())?.includes("Canvas is connected") &&
        asked[0]?.body.get("redirect_uri") === "https://beta.mytextmate.com";
      return ok ? undefined : `login ${login}, back ${back?.status}, asked ${asked[0]?.body.get("redirect_uri")}`;
    },
  },
  {
    name: "a paying school's student has their legal name and school email saved apart from their name; others don't",
    async run() {
      const problems: string[] = [];
      for (const [domain, profileAnswer, expected] of [
        ["rvsu.instructure.com", () => Response.json({ name: "Jordan Lee Smith", primary_email: "jlsmith@example.edu" }), { legalName: "Jordan Lee Smith", schoolEmail: "jlsmith@example.edu" }],
        ["rvsu.instructure.com", () => new Response("down", { status: 503 }), { legalName: null, schoolEmail: null }],
        ["fau.instructure.com", () => Response.json({ name: "Not Read", primary_email: "x@example.edu" }), { legalName: null, schoolEmail: null }],
      ] as const) {
        const fake = fakeD1();
        const asked: string[] = [];
        globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
          asked.push(url);
          if (url.endsWith("/api/v1/users/self/profile")) {
            const headers = new Headers(init.headers);
            if (headers.get("Authorization") !== "Bearer access-123" || !headers.get("User-Agent")) return new Response("no", { status: 401 });
            return profileAnswer();
          }
          return Response.json(TOKENS);
        }) as typeof fetch;
        const token = tokenOf(await text(fake, "canvas"));
        await visit(fake, `/canvas/${token}/go?domain=${domain}&name=School`);
        const back = await visit(fake, `/?code=the-code&state=${token}`);
        const row = fake.sqlite.prepare("SELECT name, legalName, schoolEmail FROM users").get() as Record<string, string | null>;
        const got = { legalName: row.legalName, schoolEmail: row.schoolEmail };
        if (!(await back?.text())?.includes("Canvas is connected")) problems.push(`${domain}: not connected`);
        if (JSON.stringify(got) !== JSON.stringify(expected)) problems.push(`${domain}: ${JSON.stringify(got)}`);
        if (row.name !== null) problems.push(`${domain}: name changed to ${row.name}`);
        if (domain !== "rvsu.instructure.com" && asked.some((url) => url.includes("/profile"))) problems.push(`${domain}: profile read`);
      }
      return problems.length ? problems.join("; ") : undefined;
    },
  },
  {
    // The first real student's first pull got a 403 within a second of connecting; minutes later it worked (2026-10-29).
    name: "a failed first pull gets one more try, and the page still says connected",
    async run() {
      const fake = fakeD1();
      fakeCanvas(() => Response.json(TOKENS));
      const token = tokenOf(await text(fake, "canvas"));
      await visit(fake, `/canvas/${token}/go?domain=rvsu.instructure.com&name=RVSU`);
      let tries = 0;
      const flaky = async () => {
        if (++tries === 1) throw new Error("Canvas /api/v1/courses: 403");
      };
      const back = await visit(fake, `/?code=the-code&state=${token}`, NOW, flaky);
      const ok = tries === 2 && back?.status === 200 && (await back.text()).includes("Canvas is connected");
      return ok ? undefined : `tries ${tries}, back ${back?.status}`;
    },
  },
  {
    // Settings page slice 4 (Mr. Levine, 2026-11-10): the way in, right after connecting.
    name: "the connected page offers a fresh link to the settings page, which opens",
    async run() {
      const fake = fakeD1();
      fakeCanvas(() => Response.json(TOKENS));
      const token = tokenOf(await text(fake, "canvas"));
      await visit(fake, `/canvas/${token}/go?domain=rvsu.instructure.com&name=RVSU`);
      const back = await canvasPage(new Request(`https://app.mytextmate.com/?code=the-code&state=${token}`), {
        db: fake.db,
        now: NOW,
        clientSecret: "secret",
        connectionsKey: KEY,
        outputs,
        pull: async () => {},
        settingsLink: (userId) => newSettingsLink(fake.db, userId, NOW),
      });
      const html = (await back?.text()) ?? "";
      const link = html.match(/href="https:\/\/app\.mytextmate\.com\/open(\/[A-Za-z0-9_-]{22})">Review your settings<\/a>/)?.[1];
      const settings = link && (await settingsVisit(fake, `/settings${link}`));
      const ok = html.includes("Canvas is connected") && html.includes("or close this page. The usual settings work fine.") && settings?.status === 200 && !!settings.html.includes("Show class names");
      return ok ? undefined : `link ${link}, settings ${settings && settings.status}`;
    },
  },
  {
    name: 'texting "settings" marks the feature used; the how-to reply names it',
    async run() {
      const fake = fakeD1();
      await text(fake, "settings");
      const { featuresUsed } = fake.sqlite.prepare("SELECT featuresUsed FROM users").get() as { featuresUsed: string };
      const howTo = howToText(false);
      return JSON.parse(featuresUsed).includes("settings") && howTo.endsWith('\n- "Settings" to change your list on a page') ? undefined : `${featuresUsed} | ${howTo}`;
    },
  },
  {
    // The settings tip's moment: today's list is capped, and 2 more were in the last 4 weeks. Moved students get it too.
    name: "the settings tip shows on a third capped list, to new and moved students alike, and names classes only with Canvas items",
    async run() {
      const results: string[] = [];
      for (const [label, moved, pulled] of [["new", false, true], ["moved", true, true], ["texted only", false, false]] as const) {
        const fake = fakeD1();
        fake.sqlite.exec(`
          INSERT INTO users (id, maxItems, tipsHeld, featuresUsed, tipsShown) VALUES ('u', 1, ${moved ? 1 : 0}, '[]', '${moved ? '["name"]' : "[]"}');
          INSERT INTO events (id, userId, title, dateTime, input, course, externalId) VALUES ('a', 'u', 'Essay 2', '${inDays(1)}', 'canvas', ${pulled ? "'ENC1101', 'assignment:1'" : "NULL, NULL"});
          INSERT INTO events (id, userId, title, dateTime, input) VALUES ('b', 'u', 'Dentist', '${inDays(2)}', 'Bandwidth');
        `);
        const user = (await store.findUser(fake.db, "u"))!;
        const before = (await buildDigest(fake.db, user, NOW, { withTip: true })).tip ?? "none";
        for (const ago of [1, 2]) {
          fake.sqlite
            .prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES (?, 'u', 'out', 'digest', 'Test', ?, 'sent', ?)")
            .run(`d${ago}`, `Hi\n\n+1 more. Reply MORE to see them.`, new Date(NOW.getTime() - ago * 86_400_000).toISOString());
        }
        const digest = await buildDigest(fake.db, user, NOW, { withTip: true });
        const classes = pulled ? ", or which classes it shows" : "";
        const ok = before === "none" && digest.tip === "settings" && digest.body.endsWith(`Tip: your list stops at 1 item. Text "settings" to change that${classes}.`);
        if (!ok) results.push(`${label}: before ${before}, ${JSON.stringify(digest.body.slice(-120))}`);
      }
      return results.length ? results.join("; ") : undefined;
    },
  },
  {
    // Referral slice 3: asked once, after a week of lists. Moved students get it too; someone who invited never does.
    name: "the invite tip shows on a 7th list in 4 weeks, to new and moved students alike, never after texting invite",
    async run() {
      const results: string[] = [];
      for (const [label, moved, invited, canvas] of [["new", false, false, false], ["moved with Canvas", true, false, true], ["invited", false, true, false]] as const) {
        const fake = fakeD1();
        fake.sqlite.exec(`
          INSERT INTO users (id, maxItems, tipsHeld, featuresUsed, tipsShown) VALUES ('u', 0, ${moved ? 1 : 0}, '${invited ? '["invite"]' : "[]"}', '${moved ? '["name"]' : "[]"}');
          INSERT INTO events (id, userId, title, dateTime, input) VALUES ('b', 'u', 'Essay', '${inDays(2)}', 'Bandwidth');
          ${canvas ? "INSERT INTO connections (userId, input, domain, accessToken) VALUES ('u', 'canvas', 'rvsu.instructure.com', 'x');" : ""}
        `);
        const user = (await store.findUser(fake.db, "u"))!;
        const sent = (days: number) => {
          for (let ago = 1; ago <= days; ago++) {
            fake.sqlite
              .prepare("INSERT OR IGNORE INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES (?, 'u', 'out', 'digest', 'Test', 'Hi', 'sent', ?)")
              .run(`d${ago}`, new Date(NOW.getTime() - ago * 86_400_000).toISOString());
          }
        };
        sent(5);
        const early = (await buildDigest(fake.db, user, NOW, { withTip: true })).tip ?? "none";
        sent(6);
        const digest = await buildDigest(fake.db, user, NOW, { withTip: true });
        const ok = early === "none" && (invited ? !digest.tip : digest.tip === "invite" && digest.body.endsWith(`\n\n${INVITE_TIP[canvas ? "canvas" : "other"]}`));
        if (!ok) results.push(`${label}: early ${early}, ${JSON.stringify(digest.body.slice(-120))}`);
      }
      // Texting "invite" marks it used.
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      await textActions(fake, "invite", []);
      const used = (fake.sqlite.prepare("SELECT featuresUsed FROM users WHERE id = 'student'").get() as { featuresUsed: string }).featuresUsed;
      if (!JSON.parse(used).includes("invite")) results.push(`featuresUsed ${used}`);
      return results.length ? results.join("; ") : undefined;
    },
  },
  {
    // 2026-11-10: a tester with one to-do got "Nothing coming up." and never heard about a seminar 7 days out.
    name: "a list with to-dos but nothing dated in range still names what's next",
    async run() {
      const fake = fakeD1();
      fake.sqlite.exec(`
        INSERT INTO users (id, lookAheadDays, maxItems) VALUES ('u', 5, 0);
        INSERT INTO events (id, userId, title, dateTime, input) VALUES ('todo', 'u', 'Make doctor appointment', NULL, 'Bandwidth');
        INSERT INTO events (id, userId, title, dateTime, input, course, externalId) VALUES ('seminar', 'u', 'Biology Seminar talk', '${inDays(7)}', 'canvas', 'BSC6936', 'assignment:9');
      `);
      const user = (await store.findUser(fake.db, "u"))!;
      const daily = await buildDigest(fake.db, user, NOW, { withTip: true });
      const reply = await buildDigest(fake.db, user, NOW);
      const everything = await buildDigest(fake.db, user, NOW, { days: "all" });
      const ok =
        /\nNothing in the next 5 days\. Next up: \w{3}, \w{3} \d+(?:, \d{4})?, \d+:\d\d [AP]M: Biology Seminar talk \(BSC6936\)\.\n\nTo do:\n- Make doctor appointment$/.test(daily.body) &&
        reply.body.includes("Nothing in the next 5 days. Next up: ") &&
        !everything.body.includes("Next up");
      return ok ? undefined : JSON.stringify({ daily: daily.body, reply: reply.body });
    },
  },
  {
    // Reflect 2026-11-10: "this week only, tennis is tuesday" moved the time, but the hour-early reminder stayed a day late.
    name: "a moved weekly repeat keeps its reminder the same time before",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const at = new Date(NOW.getTime() + 2 * 86_400_000);
      fake.sqlite
        .prepare("INSERT INTO events (id, userId, title, dateTime, repeat, remindAt, appointment, input) VALUES ('tennis', 'student', 'Tennis', ?, 'weekly:3', ?, 1, 'Bandwidth')")
        .run(at.toISOString(), new Date(at.getTime() - HOUR).toISOString());
      const moved = localDate(new Date(NOW.getTime() + 86_400_000), "America/New_York");
      await textActions(fake, "this week only, tennis is tomorrow", [{ type: "updateEvent", eventId: "tennis", localDateTime: `${moved}T19:00` }]);
      const row = fake.sqlite.prepare("SELECT dateTime, remindAt, repeat FROM events WHERE id = 'tennis'").get() as { dateTime: string; remindAt: string; repeat: string };
      const ok = Date.parse(row.dateTime) - Date.parse(row.remindAt) === HOUR && row.dateTime === localToUtc(`${moved}T19:00`, "America/New_York").toISOString() && row.repeat === "weekly:3";
      return ok ? undefined : JSON.stringify(row);
    },
  },
  {
    // Referral slice 1 (wording approved by Mr. Levine, 2026-11-10).
    name: '"invite" gets a note and a text to forward with the user\'s own code, the same code each time; RVSU and everyone else',
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR)); // a partner-school student
      const rvsu = await textActions(fake, "Invite!", []);
      const again = await textActions(fake, "invite", []);
      const other = await text(fake, "INVITE"); // a new user with no Canvas
      fake.sqlite.exec("UPDATE users SET sendTime = '19:00' WHERE id = 'student'");
      const evening = await textActions(fake, "invite", []);
      const code = (fake.sqlite.prepare("SELECT inviteCode FROM users WHERE id = 'student'").get() as { inviteCode: string }).inviteCode;
      const row = fake.sqlite.prepare("SELECT actions, aiResponse FROM messages WHERE direction = 'in' LIMIT 1").get() as { actions: string; aiResponse: string | null };
      const ok =
        /^[A-HJ-NP-Z2-9]{4}$/.test(code) &&
        rvsu === `Forward the next text to a friend who'd like their deadlines texted too.\nI get my Canvas deadlines texted to me every morning. Try it free: mytextmate.com/i/${code}` &&
        again === rvsu &&
        evening.includes("I get my Canvas deadlines texted to me every evening.") &&
        /Forward the next text to a friend who'd like a daily list of what's coming up\.\nI use MyTextMate: it texts me what's coming up every morning\. Try it free: mytextmate\.com\/i\/[A-Z2-9]{4}$/.test(other) &&
        other.startsWith("Welcome to MyTextMate!") &&
        row.actions === "invite" &&
        !row.aiResponse;
      return ok ? undefined : JSON.stringify({ code, rvsu, again, other, row });
    },
  },
  {
    // Mr. Levine, 2026-11-10: a code is our own text, forwarded to a friend, so it never reads as anything rude.
    name: "invite codes never read as anything rude, even with digits for letters",
    async run() {
      const rude = ["FUCK", "FUKK", "CUNT", "FAGS", "KKKK", "SEXY", "R4PE", "ASS5", "DAMN", "TWAT", "SLUT"].filter((code) => !isBlockedCode(code));
      const fine = ["K7Q2", "MZK2", "UDPB", "KGKK"].filter((code) => isBlockedCode(code));
      return rude.length || fine.length ? `missed ${rude.join()}; blocked ${fine.join()}` : undefined;
    },
  },
  {
    name: 'a friend\'s "RVSU K7Q2" gets the RVSU link and remembers who invited them; "START K7Q2" gets the welcome; their own code doesn\'t count',
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      await textActions(fake, "invite", []);
      const code = (fake.sqlite.prepare("SELECT inviteCode FROM users WHERE id = 'student'").get() as { inviteCode: string }).inviteCode;
      const reply = await text(fake, `RVSU ${code.toLowerCase()}`);
      const friend = fake.sqlite.prepare("SELECT u.invitedBy FROM users u JOIN contacts c ON c.userId = u.id WHERE c.address = '+15550000000'").get() as { invitedBy: string | null };
      const link = fake.sqlite.prepare("SELECT domain FROM links WHERE purpose = 'canvas'").get() as { domain: string };
      const start = await chat(fake, `START ${code}`, "+15550000002");
      const second = fake.sqlite.prepare("SELECT u.invitedBy, u.optedOut FROM users u JOIN contacts c ON c.userId = u.id WHERE c.address = '+15550000002'").get() as { invitedBy: string | null; optedOut: number };
      await textActions(fake, `RVSU ${code}`, []); // the inviter, with their own code
      const self = fake.sqlite.prepare("SELECT invitedBy FROM users WHERE id = 'student'").get() as { invitedBy: string | null };
      const ok =
        reply.startsWith("Welcome to MyTextMate! A friend invited you. I will automatically text you") &&
        reply.includes("Canvas account: https://app.mytextmate.com/canvas/") &&
        friend.invitedBy === "student" &&
        link.domain === "rvsu.instructure.com" &&
        start.startsWith("Welcome to MyTextMate! A friend invited you.") &&
        second.invitedBy === "student" &&
        second.optedOut === 0 &&
        self.invitedBy === null;
      return ok ? undefined : JSON.stringify({ reply, friend, link, start, second, self });
    },
  },
  {
    // Mr. Levine, 2026-11-10: the friend texts just the code.
    name: "a new number's first text of just a code does the inviter's word; an existing user's code-shaped word and HELP are untouched",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR)); // a partner-school inviter
      await textActions(fake, "invite", []);
      const code = (fake.sqlite.prepare("SELECT inviteCode FROM users WHERE id = 'student'").get() as { inviteCode: string }).inviteCode;
      const friend = await text(fake, ` ${code.toLowerCase()}! `);
      const invitedBy = (fake.sqlite.prepare("SELECT u.invitedBy FROM users u JOIN contacts c ON c.userId = u.id WHERE c.address = '+15550000000'").get() as { invitedBy: string | null }).invitedBy;
      // A second text of the same code from the same (no longer new) number goes to the AI as an ordinary text.
      const again = await chat(fake, code);
      const help = await chat(fake, "HELP", "+15550000003");
      const unknown = await chat(fake, "ZZZZ", "+15550000004");
      const ok =
        friend.startsWith("Welcome to MyTextMate! A friend invited you.") &&
        friend.includes("Canvas account: https://app.mytextmate.com/canvas/") &&
        invitedBy === "student" &&
        again === "" &&
        help.startsWith("MyTextMate:") &&
        unknown.startsWith("Welcome to MyTextMate! I will automatically text you") &&
        unknown.includes("/canvas/");
      return ok ? undefined : JSON.stringify({ friend, invitedBy, again, help, unknown });
    },
  },
  {
    // Reflect Nov 19 slice 8 (Mr. Levine, 2026-11-20): HELP leads with Canvas in the welcome's words, then 4 tips.
    name: "HELP tells someone without working Canvas to reply CANVAS, and a connected student that it's connected, at their own time",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      fake.sqlite.exec("UPDATE users SET sendTime = '07:00' WHERE id = 'student'");
      const mine = await chat(fake, "help", "+15550000001");
      fake.sqlite.exec("UPDATE connections SET brokenAt = '2026-11-01T00:00:00Z' WHERE userId = 'student'");
      const broken = await chat(fake, "HELP", "+15550000001");
      const stranger = await chat(fake, "HELP", "+15550000005");
      const ok =
        mine.startsWith("MyTextMate: Your Canvas is already connected, so I will automatically text you your assignments every day at a time of your choosing (yours is 7am).\n\n1. ") &&
        broken.startsWith("MyTextMate: Reply CANVAS to receive a link where you can connect to your school's Canvas account, and I will automatically text you your assignments every day at a time of your choosing (yours is 7am).") &&
        stranger.startsWith("MyTextMate: Reply CANVAS to receive a link") &&
        stranger.includes("(default is 8am)") &&
        stranger.includes('until you text "bought stamps".') &&
        stranger.endsWith("Text our help line at (954) 603-4733. A human answers, so response times may vary. Msg & data rates may apply. Reply STOP to opt out.") &&
        !stranger.includes("/canvas/");
      return ok ? undefined : JSON.stringify({ mine, broken, stranger });
    },
  },
  {
    // Referral slice 2: a friend of an inviter with no partner-school Canvas is told a friend invited them, never who.
    name: 'a non-RVSU inviter\'s friend gets "A friend invited you." in the welcome',
    async run() {
      const fake = fakeD1();
      fake.sqlite.exec("INSERT INTO users (id) VALUES ('student'); INSERT INTO contacts (userId, output, address) VALUES ('student', 'Test', '+15550000001');");
      await textActions(fake, "invite", []);
      const code = (fake.sqlite.prepare("SELECT inviteCode FROM users WHERE id = 'student'").get() as { inviteCode: string }).inviteCode;
      const friend = await text(fake, code);
      const ok = friend.startsWith("Welcome to MyTextMate! A friend invited you. I will automatically text you") && friend.includes("Msg & data rates may apply") && friend.includes("/canvas/");
      return ok ? undefined : friend;
    },
  },
  {
    name: "the invite page names the right word and counts visits, never the inviter; a code nobody owns still works",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      fake.sqlite.exec("UPDATE users SET name = 'Sam'");
      await textActions(fake, "invite", []);
      await text(fake, "invite"); // someone with no Canvas
      const [rvsuCode, otherCode] = (fake.sqlite.prepare("SELECT inviteCode FROM users ORDER BY id = 'student' DESC").all() as { inviteCode: string }[]).map((row) => row.inviteCode);
      const template = async () => '<html><head><title>How MyTextMate Uses AI | MyTextMate</title><link href="/legal/ai" rel="canonical"/></head><body><h1 class="blog-post-title">AI</h1><div class="w-richtext"><p>old</p></div></div><footer>f</footer></body></html>';
      const visit = async (path: string) => {
        const response = await invitePage(new Request(`https://www.mytextmate.com${path}`), { db: fake.db, now: NOW, number: "+18445550123", template });
        return response && (await response.text());
      };
      const rvsu = (await visit(`/i/${rvsuCode.toLowerCase()}`))!;
      await visit(`/i/${rvsuCode}`);
      const other = (await visit(`/i/${otherCode}`))!;
      const unknown = (await visit("/i/ZZZZ"))!;
      const visits = (fake.sqlite.prepare("SELECT SUM(visits) AS n FROM inviteVisits WHERE code = ?").get(rvsuCode) as { n: number }).n;
      const ok =
        rvsu.includes("<title>Get your Canvas deadlines by text | MyTextMate</title>") &&
        rvsu.includes("A friend invited you. Every morning, one text with what's due. Free for RVSU students.") &&
        rvsu.includes(`href="sms:+18445550123?&body=${rvsuCode}"`) &&
        rvsu.includes(">Start by text</a>") &&
        rvsu.includes(`By texting ${rvsuCode}, you agree`) &&
        rvsu.includes(`On a computer? Text ${rvsuCode} to (844) 555-0123.`) &&
        !rvsu.includes("Sam") &&
        !rvsu.includes("old") &&
        rvsu.includes("<footer>f</footer>") &&
        other.includes("Never forget what's coming up") &&
        other.includes(`body=${otherCode}"`) &&
        unknown.includes("body=START\"") &&
        visits === 2 &&
        (await visit("/legal/ai")) === null;
      return ok ? undefined : JSON.stringify({ visits, rvsu: rvsu.slice(0, 900) });
    },
  },
  {
    // Mr. Levine, 2026-11-10: inviters who actually get Canvas deadlines, at any school, are one group; everyone else
    // (a broken partner-school login included) the other.
    name: "an inviter with working Canvas at any school sends the Canvas invite with their school picked; a broken login sends the general one",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      fake.sqlite.exec("UPDATE connections SET domain = 'fau.instructure.com'");
      const fau = (await textActions(fake, "invite", [])).split("\n")[1];
      const code = (fake.sqlite.prepare("SELECT inviteCode FROM users WHERE id = 'student'").get() as { inviteCode: string }).inviteCode;
      const friend = await text(fake, code);
      const link = fake.sqlite.prepare("SELECT domain FROM links WHERE purpose = 'canvas'").get() as { domain: string } | undefined;
      const template = async () => '<html><head><title>How MyTextMate Uses AI | MyTextMate</title><link href="/legal/ai" rel="canonical"/></head><body><h1 class="blog-post-title">AI</h1><div class="w-richtext"><p>old</p></div></div></body></html>';
      const page = await (await invitePage(new Request(`https://www.mytextmate.com/i/${code}`), { db: fake.db, now: NOW, number: "+18445550123", template }))!.text();
      const picker = (await (await visit(fake, `/canvas/${tokenOf(friend)}`))?.text()) ?? "";
      fake.sqlite.exec("UPDATE connections SET domain = 'rvsu.instructure.com', brokenAt = '2026-11-01T00:00:00.000Z'");
      const broken = (await textActions(fake, "invite", [])).split("\n")[1];
      const second = await chat(fake, code, "+15550000002");
      const ok =
        fau.startsWith("I get my Canvas deadlines texted to me") &&
        friend.startsWith("Welcome to MyTextMate! A friend invited you.") &&
        friend.includes("log into your school's Canvas account") &&
        link?.domain === "fau.instructure.com" &&
        picker.includes(">Continue with Florida Atlantic University</a>") &&
        page.includes("one text with what's due. Free while in beta.") &&
        broken.startsWith("I use MyTextMate: it texts me what's coming up") &&
        second.startsWith("Welcome to MyTextMate! A friend invited you.") &&
        second.includes("/canvas/");
      return ok ? undefined : JSON.stringify({ fau, friend, link, broken, second, page: page.slice(0, 600) });
    },
  },
  {
    name: "Canvas refusing the code, or the student saying no, saves nothing",
    async run() {
      const fake = fakeD1();
      fakeCanvas(() => Response.json({ error: "invalid_grant" }, { status: 400 }));
      notices.length = 0;
      const token = tokenOf(await text(fake, "canvas"));
      await visit(fake, `/canvas/${token}/go?domain=rvsu.instructure.com`);
      const denied = await visit(fake, `/?error=access_denied&state=${token}`);
      const refused = await visit(fake, `/?code=bad&state=${token}`);
      const rows = fake.sqlite.prepare("SELECT COUNT(*) AS n FROM connections").get() as { n: number };
      const ok = (await denied?.text())?.includes("didn't connect") && refused?.status === 502 && (await refused.text()).includes("didn't connect") && rows.n === 0 && !notices.length;
      return ok ? undefined : `denied ${denied?.status}, refused ${refused?.status}, rows ${rows.n}, notices ${notices.length}`;
    },
  },
  {
    name: "a school without the key is named, offered texting, and saved as a lead once",
    async run() {
      const fake = fakeD1();
      const token = tokenOf(await text(fake, "canvas"));
      await visit(fake, `/canvas/${token}/go?domain=hbs.instructure.com&name=${encodeURIComponent("Harvard <Business> School")}`);
      const back = async () => (await visit(fake, `/?error=unauthorized_client&error_description=x&state=${token}`))?.text();
      const html = await back();
      await back();
      const leads = fake.sqlite.prepare("SELECT domain, name FROM leads").all();
      const ok =
        html?.includes("<h1>Harvard &#60;Business&#62; School hasn't turned on MyTextMate yet</h1>") &&
        html.includes("text me your assignments") &&
        JSON.stringify(leads) === JSON.stringify([{ domain: "hbs.instructure.com", name: "Harvard <Business> School" }]);
      return ok ? undefined : `${html}, leads ${JSON.stringify(leads)}`;
    },
  },
  {
    name: "a login that takes longer than the link's 20 hours still connects, for a day once a school was picked",
    async run() {
      // 3 of 4 lost logins came back 30 minutes to 2 hours after their 1-hour link expired (2026-11-04); links last 20 hours
      // since 2026-11-06, and a picked school's login is still honored until a day after the link was made.
      const late = async (pick: boolean, afterMs: number) => {
        const fake = fakeD1();
        fakeCanvas(() => Response.json(TOKENS));
        const token = tokenOf(await text(fake, "canvas"));
        if (pick) await visit(fake, `/canvas/${token}/go?domain=rvsu.instructure.com&name=RVSU`);
        const back = await visit(fake, `/?code=the-code&state=${token}`, new Date(NOW.getTime() + afterMs));
        const connections = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM connections").get() as { n: number }).n;
        return `${back?.status} ${connections}`;
      };
      const picker = async (afterMs: number) => {
        const fake = fakeD1();
        const token = tokenOf(await text(fake, "canvas"));
        return (await visit(fake, `/canvas/${token}`, new Date(NOW.getTime() + afterMs)))?.status;
      };
      const got = { ninetyMinutes: await late(true, 90 * 60_000), pastLink: await late(true, 21 * HOUR), dayLater: await late(true, 25 * HOUR), notPicked: await late(false, 21 * HOUR), pickerOpen: await picker(19 * HOUR), pickerLate: await picker(21 * HOUR) };
      const ok = got.ninetyMinutes === "200 1" && got.pastLink === "200 1" && got.dayLater === "404 0" && got.notPicked === "404 0" && got.pickerOpen === 200 && got.pickerLate === 404;
      return ok ? undefined : JSON.stringify(got);
    },
  },
  {
    name: "an expired, made-up or malformed link says it expired",
    async run() {
      const fake = fakeD1();
      const token = tokenOf(await text(fake, "canvas"));
      const statuses = [
        // 21 hours on: the link is made on the real clock, which earlier tests (like a 3-second retry) move past NOW.
        (await visit(fake, `/canvas/${token}`, new Date(NOW.getTime() + 21 * HOUR)))?.status,
        (await visit(fake, `/canvas/${"A".repeat(22)}`))?.status,
        (await visit(fake, "/canvas/short"))?.status,
        (await visit(fake, `/?state=${"A".repeat(22)}&code=abc`))?.status,
      ];
      return statuses.every((status) => status === 404) ? undefined : JSON.stringify(statuses);
    },
  },
  {
    name: "a school address that isn't a web address is refused",
    async run() {
      const fake = fakeD1();
      const token = tokenOf(await text(fake, "canvas"));
      const statuses = await Promise.all(
        ["evil.com/x", "javascript:alert(1)", "", "localhost"].map(async (domain) => (await visit(fake, `/canvas/${token}/go?domain=${encodeURIComponent(domain)}`))?.status),
      );
      return statuses.every((status) => status === 400) ? undefined : JSON.stringify(statuses);
    },
  },
  {
    name: "other addresses on app are left alone (they lead to texting)",
    async run() {
      const fake = fakeD1();
      return (await visit(fake, "/")) === null && (await visit(fake, "/some/page?x=1")) === null ? undefined : "a page was returned";
    },
  },
  {
    name: "the pull refreshes an expired token, then saves every planner item but announcements",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() - 1000));
      const asked = fakeCanvasApi(() => PLANNER);
      await pull(fake.db, "student", NOW);
      const rows = pulledRows(fake);
      const saved = await store.findConnection(fake.db, "student", "canvas");
      const expected = [
        { externalId: "assignment:1", title: "Essay 2", course: "ENC1101", done: 0, allDay: 0, input: "canvas" },
        { externalId: "assignment:5", title: "Lab 3", course: "ENC1101", done: 1, allDay: 0, input: "canvas" },
        { externalId: "calendar_event:4", title: "Club fair", course: null, done: 0, allDay: 1, input: "canvas" },
        { externalId: "quiz:2", title: "Quiz 4", course: "ENC1101", done: 1, allDay: 0, input: "canvas" },
      ];
      const problems = [
        JSON.stringify(rows) === JSON.stringify(expected) ? "" : `rows ${JSON.stringify(rows)}`,
        asked[0]?.path === "rvsu.instructure.com/login/oauth2/token" ? "" : `first asked ${asked[0]?.path}`,
        asked[0]?.body?.get("grant_type") === "refresh_token" && asked[0].body.get("refresh_token") === "the-refresh" && asked[0].body.get("redirect_uri") === "https://app.mytextmate.com" ? "" : "refresh request body",
        clubFair(fake) === localToUtc(`${localDate(new Date(inDays(3)), "America/New_York")}T23:59`, "America/New_York").toISOString() ? "" : `all-day at ${clubFair(fake)}`,
        asked.slice(1).every((a) => a.token === "Bearer new-access") ? "" : "API not called with the new token",
        asked.every((a) => a.userAgent?.startsWith("MyTextMate")) ? "" : "a request without our User-Agent",
        saved && (await decrypt(KEY, saved.accessToken)) === "new-access" && new Date(saved.expiresAt!) > NOW ? "" : "new token not saved",
      ].filter(Boolean);
      return problems.length ? problems.join("; ") : undefined;
    },
  },
  {
    name: "a token that's still good is used as is",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const asked = fakeCanvasApi(() => PLANNER);
      await pull(fake.db, "student", NOW);
      return asked.every((a) => a.path !== "rvsu.instructure.com/login/oauth2/token" && a.token === "Bearer old-access") ? undefined : JSON.stringify(asked);
    },
  },
  {
    name: "a second pull updates in place, removes what's gone, and never undoes a done",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      let planner = PLANNER;
      fakeCanvasApi(() => planner);
      await pull(fake.db, "student", NOW);
      fake.sqlite.exec("UPDATE events SET done = 1 WHERE externalId = 'assignment:1'");
      fake.sqlite.exec("INSERT INTO events (id, userId, title, dateTime, input) VALUES ('texted', 'student', 'Dentist', '" + inDays(1) + "', 'Bandwidth')");
      planner = [{ ...PLANNER[0], plannable: { title: "Essay 2 (final)" } }, PLANNER[1]];
      await pull(fake.db, "student", NOW);
      const rows = pulledRows(fake);
      const expected = [
        { externalId: null, title: "Dentist", course: null, done: 0, allDay: 0, input: "Bandwidth" },
        { externalId: "assignment:1", title: "Essay 2 (final)", course: "ENC1101", done: 1, allDay: 0, input: "canvas" },
        { externalId: "quiz:2", title: "Quiz 4", course: "ENC1101", done: 1, allDay: 0, input: "canvas" },
      ];
      return JSON.stringify(rows) === JSON.stringify(expected) ? undefined : JSON.stringify(rows);
    },
  },
  {
    name: "the list shows a Canvas item's class, and never shows done ones",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fakeCanvasApi(() => PLANNER);
      await pull(fake.db, "student", NOW);
      const user = (await store.findUser(fake.db, "student"))!;
      const { body } = await buildDigest(fake.db, user, NOW);
      const ok = body.includes("\nEssay 2 (ENC1101)") && body.includes("\nClub fair") && !body.includes("Quiz 4") && !body.includes("Lab 3") && !body.includes("Welcome");
      return ok ? undefined : body;
    },
  },
  {
    name: "a Canvas outage or our own bad request throws (so the digest goes out without it) and texts no one, and the token never leaves the school",
    async run() {
      const refused = fakeD1();
      await connected(refused, new Date(NOW.getTime() - 1000));
      fakeCanvasApi(() => PLANNER, { "/login/oauth2/token": () => new Response("down for maintenance", { status: 503 }) });
      const refreshError = await pull(refused.db, "student", NOW).then(() => "no error", (error) => String(error));

      const elsewhere = fakeD1();
      await connected(elsewhere, new Date(NOW.getTime() + 30 * 60_000));
      const asked = fakeCanvasApi(() => PLANNER, {
        "/api/v1/courses": () => new Response("[]", { headers: { Link: '<https://evil.example/api/v1/courses?page=2>; rel="next"' } }),
      });
      await pull(elsewhere.db, "student", NOW);
      const broken = (await store.findConnection(refused.db, "student", "canvas"))?.brokenAt;

      // A 400 that isn't "invalid_grant" is our own request gone wrong: it must never text the student (Canvas's source).
      const ours = fakeD1();
      await connected(ours, new Date(NOW.getTime() - 1000));
      const before = notices.length;
      fakeCanvasApi(() => PLANNER, { "/login/oauth2/token": () => Response.json({ error: "invalid_request", error_description: "redirect_uri does not match" }, { status: 400 }) });
      const oursError = await pull(ours.db, "student", NOW).then(() => "no error", (error) => String(error));
      const oursBroken = (await store.findConnection(ours.db, "student", "canvas"))?.brokenAt;

      const ok = refreshError.includes("503") && !broken && pulledRows(refused).length === 0 && asked.every((a) => a.path.startsWith("rvsu.instructure.com")) &&
        oursError.includes("invalid_request") && !oursBroken && notices.length === before;
      return ok ? undefined : `${refreshError}; broken ${broken}; ours ${oursError}, broken ${oursBroken}; asked ${JSON.stringify(asked.map((a) => a.path))}`;
    },
  },
  {
    // Canvas slice 6 (2026-10-29): only the student can fix a refused login, so they're told once, and pulls stop asking.
    name: "a refused login marks the connection broken and texts once to reply canvas; later pulls skip it",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() - 1000));
      const before = notices.length;
      const asked = fakeCanvasApi(() => PLANNER, { "/login/oauth2/token": () => Response.json({ error: "invalid_grant" }, { status: 400 }) });
      const first = await pull(fake.db, "student", NOW).then(() => "ok", (error) => String(error));
      const askedFirst = asked.length;
      await pull(fake.db, "student", new Date(NOW.getTime() + 86_400_000));
      const texts = notices.slice(before);
      const broken = (await store.findConnection(fake.db, "student", "canvas"))?.brokenAt;
      const ok = first === "ok" && broken === NOW.toISOString() && asked.length === askedFirst &&
        texts.length === 1 && texts[0].includes('Reply CANVAS to reconnect.');
      return ok ? undefined : `first ${first}, broken ${broken}, asked ${askedFirst} then ${asked.length}, texts ${JSON.stringify(texts)}`;
    },
  },
  {
    name: "a revoked token (401 from the API) is broken too, and connecting again clears it",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fakeCanvasApi(() => PLANNER, { "/api/v1/courses": () => new Response("Invalid access token", { status: 401 }) });
      await pull(fake.db, "student", NOW);
      const broken = (await store.findConnection(fake.db, "student", "canvas"))?.brokenAt;
      await store.saveConnection(fake.db, { userId: "student", input: "canvas", domain: "rvsu.instructure.com", accountId: "42", accessToken: await encrypt(KEY, "again"), refreshToken: null, expiresAt: null });
      const after = (await store.findConnection(fake.db, "student", "canvas"))?.brokenAt;
      fakeCanvasApi(() => PLANNER);
      await pull(fake.db, "student", NOW);
      const ok = broken === NOW.toISOString() && after === null && pulledRows(fake).length === 4;
      return ok ? undefined : `broken ${broken}, after reconnect ${after}, rows ${pulledRows(fake).length}`;
    },
  },
  {
    name: "the pull asks for everything ahead (no end date) and saves its item count",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const urls: string[] = [];
      const base = fakeCanvasApi(() => PLANNER);
      const fetchBefore = globalThis.fetch;
      globalThis.fetch = ((url: string, init?: RequestInit) => (urls.push(url), fetchBefore(url, init))) as typeof fetch;
      await pull(fake.db, "student", NOW);
      const planner = new URL(urls.find((url) => url.includes("/planner/items"))!);
      const stats = fake.sqlite.prepare("SELECT lastPullAt, lastPullItems, lastPullStopped FROM connections").get() as Record<string, unknown>;
      const ok = planner.searchParams.has("start_date") && !planner.searchParams.has("end_date") && base.length > 0 &&
        stats.lastPullAt === NOW.toISOString() && stats.lastPullItems === PLANNER.length && stats.lastPullStopped === 0;
      return ok ? undefined : `${planner}, ${JSON.stringify(stats)}`;
    },
  },
  {
    name: "a pull that hits the 50-page guard is saved as stopped and removes nothing",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fake.sqlite.exec(`INSERT INTO events (id, userId, title, dateTime, input, externalId) VALUES ('old', 'student', 'Old item', '${inDays(20)}', 'canvas', 'assignment:999')`);
      let page = 0;
      fakeCanvasApi(() => PLANNER, {
        "/api/v1/planner/items": () => {
          page++;
          const item = { ...PLANNER[0], plannable_id: page, plannable: { title: `Item ${page}` } };
          return Response.json([item], { headers: { Link: `<https://rvsu.instructure.com/api/v1/planner/items?page=${page + 1}>; rel="next"` } });
        },
      });
      const error = console.error;
      const logged: string[] = [];
      console.error = (line: string) => void logged.push(line);
      await pull(fake.db, "student", NOW);
      console.error = error;
      const stats = fake.sqlite.prepare("SELECT lastPullItems, lastPullStopped FROM connections").get() as Record<string, number>;
      const old = fake.sqlite.prepare("SELECT COUNT(*) AS n FROM events WHERE externalId = 'assignment:999'").get() as { n: number };
      const ok = page === 50 && stats.lastPullItems === 50 && stats.lastPullStopped === 1 && old.n === 1 && logged.some((line) => line.includes("stopped at 50 pages"));
      return ok ? undefined : `pages ${page}, ${JSON.stringify(stats)}, old ${old.n}, logged ${JSON.stringify(logged)}`;
    },
  },
  {
    name: "a pull with nothing changed writes nothing",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fakeCanvasApi(() => PLANNER);
      await pull(fake.db, "student", NOW);
      fake.sqlite.exec(`
        CREATE TABLE writes (n INTEGER);
        CREATE TRIGGER counted AFTER UPDATE ON events BEGIN INSERT INTO writes VALUES (1); END;
      `);
      await pull(fake.db, "student", NOW);
      const unchanged = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM writes").get() as { n: number }).n;
      await pull(fake.db, "student", new Date(NOW.getTime() + 1000));
      fakeCanvasApi(() => [{ ...PLANNER[0], plannable: { title: "Essay 2 v2" } }, ...PLANNER.slice(1)]);
      await pull(fake.db, "student", NOW);
      const changed = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM writes").get() as { n: number }).n;
      return unchanged === 0 && changed === 1 ? undefined : `unchanged pull wrote ${unchanged}, changed pull wrote ${changed}`;
    },
  },
  {
    // A cross-listed class gives each section a copy of the same item (2026-11-02): one saved item, done if either is.
    name: "a cross-listed item's two copies are saved once, done if either copy is, and an extra copy already saved goes",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const copy = { plannable_type: "assignment", plannable_date: inDays(1), course_id: 7, plannable: { title: "Hark" } };
      fakeCanvasApi(() => [{ ...copy, plannable_id: 20 }, { ...copy, plannable_id: 21, plannable: { title: "hark" } }]);
      fake.sqlite.exec("INSERT INTO events (id, userId, title, dateTime, input, externalId, course) VALUES ('extra', 'student', 'Hark', '" + inDays(1) + "', 'canvas', 'assignment:21', 'ENC1101')");
      await pull(fake.db, "student", NOW);
      const before = pulledRows(fake);
      fakeCanvasApi(() => [{ ...copy, plannable_id: 21, submissions: { submitted: true } }, { ...copy, plannable_id: 20, submissions: { submitted: false } }]);
      await pull(fake.db, "student", NOW);
      const after = pulledRows(fake);
      const ok = before.length === 1 && before[0].externalId === "assignment:20" && before[0].done === 0 &&
        after.length === 1 && after[0].externalId === "assignment:20" && after[0].done === 1;
      return ok ? undefined : `before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`;
    },
  },
  {
    // Saved titles are plain ASCII, like every text (Mr. Levine, 2026-11-02), and a pull compares the plain title, so
    // an item with an emoji or accent isn't rewritten on every pull.
    name: "a Canvas title with emoji and accents is saved plain, and the next pull doesn't rewrite it",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fakeCanvasApi(() => [{ ...PLANNER[0], plannable: { title: "Café chat 😜 – José’s “notes”" } }]);
      await pull(fake.db, "student", NOW);
      const { title } = fake.sqlite.prepare("SELECT title FROM events WHERE externalId = 'assignment:1'").get() as { title: string };
      fake.sqlite.exec("CREATE TABLE writes (n INTEGER); CREATE TRIGGER counted AFTER UPDATE ON events BEGIN INSERT INTO writes VALUES (1); END;");
      await pull(fake.db, "student", new Date(NOW.getTime() + 1000));
      const writes = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM writes").get() as { n: number }).n;
      return title === `Cafe chat - Jose's "notes"` && writes === 0 ? undefined : `saved ${JSON.stringify(title)}, second pull wrote ${writes}`;
    },
  },
  {
    // Done stays a flag Canvas can't undo; delete hides a Canvas item for good, since the next pull would bring it back
    // (decided 2026-10-29). A texted event is ours, so delete really deletes it.
    name: '"done" on a Canvas item marks it done; "delete" hides it for good; a texted event is still deleted',
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fakeCanvasApi(() => PLANNER);
      await pull(fake.db, "student", NOW);
      fake.sqlite.exec(`INSERT INTO events (id, userId, title, dateTime, input) VALUES ('texted', 'student', 'Dentist', '${inDays(1)}', 'Bandwidth')`);
      const idOf = (externalId: string) => (fake.sqlite.prepare("SELECT id FROM events WHERE externalId = ?").get(externalId) as { id: string }).id;
      const replies = [
        await textActions(fake, "done essay 2", [{ type: "updateEvent", eventId: idOf("assignment:1"), done: true }]),
        await textActions(fake, "delete club fair", [{ type: "deleteEvent", eventId: idOf("calendar_event:4") }]),
        await textActions(fake, "delete dentist", [{ type: "deleteEvent", eventId: "texted" }]),
      ];
      await pull(fake.db, "student", NOW);
      const rows = fake.sqlite.prepare("SELECT title, done, hidden FROM events ORDER BY title").all();
      const muted = (fake.sqlite.prepare("SELECT muted FROM users").get() as { muted: string }).muted;
      // A hidden item keeps its row, flagged, so "show club fair" knows its name (Canvas slice 8b).
      const expected = [{ title: "Club fair", done: 0, hidden: 1 }, { title: "Essay 2", done: 1, hidden: 0 }, { title: "Lab 3", done: 1, hidden: 0 }, { title: "Quiz 4", done: 1, hidden: 0 }];
      const ok = JSON.stringify(rows) === JSON.stringify(expected) && muted === '{"events":["calendar_event:4"]}' &&
        replies[0] === "Nice, Essay 2 done!" && /^Hidden: \w{3}, \w{3} \d+(?:, \d{4})?: Club fair\. Reply "show club fair" to bring it back\.$/.test(replies[1]) &&
        replies[2].startsWith("Deleted: ") && replies[2].endsWith("Dentist");
      return ok ? undefined : `rows ${JSON.stringify(rows)}, muted ${muted}, replies ${JSON.stringify(replies)}`;
    },
  },
  {
    // Legacy's skip lists copy straight across (lib/controllers/message in legacy, checked 2026-10-29): course IDs, group
    // IDs, item types, and bare item IDs. Hidden items are skipped, and ones already saved are removed.
    name: "the pull skips hidden classes, groups, types and items, and removes ones already saved",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const planner = [
        ...PLANNER,
        { plannable_id: 6, plannable_type: "assignment", plannable_date: inDays(2), course_id: 8, plannable: { title: "Orientation module" }, submissions: { submitted: false } },
        { plannable_id: 7, plannable_type: "discussion_topic", plannable_date: inDays(2), group_id: 30, plannable: { title: "Group check-in" } },
        { plannable_id: 8, plannable_type: "wiki_page", plannable_date: inDays(2), course_id: 7, plannable: { title: "Week 9 notes" } },
      ];
      fakeCanvasApi(() => planner);
      await pull(fake.db, "student", NOW);
      const before = pulledRows(fake).length;
      fake.sqlite.exec(`UPDATE users SET muted = '{"classes":[8],"groups":[30],"types":["wiki_page"],"events":[1]}'`);
      await pull(fake.db, "student", NOW);
      // A single hidden item is kept, flagged hidden (Canvas slice 8b); hidden classes, groups and types are skipped.
      const titles = (fake.sqlite.prepare("SELECT title, hidden FROM events ORDER BY externalId").all() as { title: string; hidden: number }[])
        .map((row) => `${row.title}${row.hidden ? " (hidden)" : ""}`);
      const ok = before === 7 && JSON.stringify(titles) === JSON.stringify(["Essay 2 (hidden)", "Lab 3", "Club fair", "Quiz 4"]);
      return ok ? undefined : `before ${before}, after ${JSON.stringify(titles)}`;
    },
  },
  {
    // Canvas slice 8a (2026-10-29): the AI copies the words, code matches them. Hiding removes items now; showing brings
    // them back with a pull after the reply.
    name: '"hide ENC1101 and calendar events" hides both and says how to bring one back; "show ENC1101" brings its items back',
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fakeCanvasApi(() => PLANNER);
      await pull(fake.db, "student", NOW);
      const hid = await textActions(fake, "hide ENC1101 and calendar events", [{ type: "updateUser", changes: { hide: ["ENC1101", "calendar events"] } }]);
      const afterHide = pulledRows(fake).length;
      await pull(fake.db, "student", NOW);
      const afterPull = pulledRows(fake).length;
      const muted = (fake.sqlite.prepare("SELECT muted FROM users").get() as { muted: string }).muted;
      const shown = await textActions(fake, "show ENC1101", [{ type: "updateUser", changes: { show: ["ENC1101"] } }], [pull]);
      const titles = pulledRows(fake).map((row) => row.title);
      const unknown = await textActions(fake, "hide chem", [{ type: "updateUser", changes: { hide: ["chem"] } }]);
      const ok = hid === 'Hidden: ENC1101 and calendar events. Reply "show ENC1101" to bring one back.' && afterHide === 0 && afterPull === 0 &&
        muted === '{"classes":[7],"types":["calendar_event"]}' && shown === "Showing again: ENC1101." &&
        JSON.stringify(titles) === JSON.stringify(["Essay 2", "Lab 3", "Quiz 4"]) && unknown === 'I couldn\'t find "chem" in your classes or groups: ENC1101, Bio Study Group.';
      return ok ? undefined : `${hid} / ${afterHide}, ${afterPull}, ${muted} / ${shown} / ${JSON.stringify(titles)} / ${unknown}`;
    },
  },
  {
    // Words that match several classes hide them all, and the reply names each (decided 2026-10-29).
    name: "matching: every class a word fits, any spacing or case, item types by their plural, and words that match nothing",
    async run() {
      const courses = [
        { id: 1, code: "BSC2010", name: "Biology I" },
        { id: 2, code: "BSC2011", name: "Biology Lab" },
        { id: 3, code: "ENC1101", name: "Composition I" },
      ];
      const matched = matchHidden(["bio", "enc 1101", "my ENC1101 class", "Peer Reviews", "quizzes", "chem"], { courses, groups: [], items: [] });
      const got = JSON.stringify({ classes: matched.classes.map((course) => course.code), types: matched.types.map((item) => item.type), unknown: matched.unknown });
      const expected = JSON.stringify({ classes: ["BSC2010", "BSC2011", "ENC1101"], types: ["assessment_request", "quiz"], unknown: ["chem"] });
      return got === expected ? undefined : got;
    },
  },
  {
    // Tips by moment (2026-11-02): the hide tip comes once they've hidden 2 items from a class still on their list, and
    // "what's hidden?" is dropped, so something hidden alone brings no tip.
    name: "the hide tip waits for 2 items hidden from one class, and \"what's hidden?\" never shows",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fakeCanvasApi(() => PLANNER);
      await pull(fake.db, "student", NOW);
      const user = (await store.findUser(fake.db, "student"))!;
      user.featuresUsed = FEATURES.filter((feature) => feature !== "hide" && feature !== "hidden");
      user.muted = { types: ["wiki_page"] };
      const before = await buildDigest(fake.db, user, NOW, { withTip: true });
      fake.sqlite.exec(`INSERT INTO events (id, userId, title, dateTime, input, externalId, course, hidden) VALUES
        ('h1', 'student', 'Reading 1', '${inDays(5)}', 'canvas', 'assignment:91', 'ENC1101', 1),
        ('h2', 'student', 'Reading 2', '${inDays(6)}', 'canvas', 'assignment:92', 'ENC1101', 1)`);
      const after = await buildDigest(fake.db, user, NOW, { withTip: true });
      const ok = before.tip === undefined && after.tip === "hide" && after.body.endsWith('Tip: don\'t need ENC1101 on your list? Reply "hide ENC1101".');
      return ok ? undefined : `${before.body} / ${after.body}`;
    },
  },
  {
    // Canvas slice 8b (2026-10-29): a group's items go with a pull after the reply, and come back the same way.
    name: '"hide my bio study group" hides its items and "show bio study group" brings them back; a groups outage keeps the last list',
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const planner = [...PLANNER, { plannable_id: 7, plannable_type: "discussion_topic", plannable_date: inDays(2), group_id: 30, plannable: { title: "Group check-in" } }];
      fakeCanvasApi(() => planner);
      await pull(fake.db, "student", NOW);
      const titles = () => pulledRows(fake).map((row) => row.title);
      const before = titles().includes("Group check-in");
      const hid = await textActions(fake, "hide my bio study group", [{ type: "updateUser", changes: { hide: ["bio study group"] } }], [pull]);
      const gone = !titles().includes("Group check-in");
      const shown = await textActions(fake, "show bio study group", [{ type: "updateUser", changes: { show: ["bio study group"] } }], [pull]);
      const back = titles().includes("Group check-in");
      fakeCanvasApi(() => planner, { "/api/v1/users/self/groups": () => new Response("down", { status: 503 }) });
      const warn = console.warn;
      console.warn = () => {};
      await pull(fake.db, "student", NOW);
      console.warn = warn;
      const groups = (fake.sqlite.prepare("SELECT groups FROM connections").get() as { groups: string }).groups;
      const ok = before && gone && back && hid === 'Hidden: Bio Study Group. Reply "show bio study group" to bring it back.' &&
        shown === "Showing again: Bio Study Group." && groups === '[{"id":30,"name":"Bio Study Group"}]';
      return ok ? undefined : `before ${before}, gone ${gone}, back ${back} / ${hid} / ${shown} / ${groups}`;
    },
  },
  {
    // A hidden item keeps its name (decided 2026-10-29), so it can be listed and shown again, even one hidden in legacy
    // by its bare Canvas ID.
    name: '"what\'s hidden?" lists classes, types and items; "show club fair" brings back an item hidden in legacy',
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fake.sqlite.exec(`UPDATE users SET muted = '{"events":[4],"types":["assessment_request"]}'`);
      fakeCanvasApi(() => PLANNER);
      await pull(fake.db, "student", NOW);
      await textActions(fake, "hide ENC1101", [{ type: "updateUser", changes: { hide: ["ENC1101"] } }]);
      const user = (await store.findUser(fake.db, "student"))!;
      const listBefore = (await buildDigest(fake.db, user, NOW)).body;
      const hidden = await textActions(fake, "what's hidden?", [{ type: "readEvents", hidden: true }]);
      const shown = await textActions(fake, "show club fair", [{ type: "updateUser", changes: { show: ["club fair"] } }]);
      await pull(fake.db, "student", NOW);
      const listAfter = (await buildDigest(fake.db, (await store.findUser(fake.db, "student"))!, NOW)).body;
      const muted = (fake.sqlite.prepare("SELECT muted FROM users").get() as { muted: string }).muted;
      const nothing = await textActions(fake, "show ENC1101", [{ type: "updateUser", changes: { show: ["ENC1101", "peer reviews"] } }]).then(() =>
        textActions(fake, "what's hidden?", [{ type: "readEvents", hidden: true }]),
      );
      const ok = !listBefore.includes("Club fair") && listAfter.includes("Club fair") &&
        /^Hidden from your list:\nENC1101\npeer reviews\n\w{3}, \w{3} \d+(?:, \d{4})?: Club fair\nReply "show" and a name to bring one back\.$/.test(hidden) &&
        shown === "Showing again: Club fair." && muted === '{"types":["assessment_request"],"classes":[7]}' && nothing === "Nothing is hidden from your list.";
      return ok ? undefined : `${JSON.stringify(hidden)} / ${shown} / ${muted} / ${nothing} / before ${listBefore.includes("Club fair")}, after ${listAfter.includes("Club fair")}`;
    },
  },
  {
    name: "\"what's in a month\" shows only that stretch, with no to-dos, and says so when it's empty (#531)",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const user = (await store.findUser(fake.db, "student"))!;
      // The month after next, and the one after that, from the 1st to the last day (local dates).
      const month = (ahead: number) => {
        const first = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + ahead, 1));
        const last = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + ahead + 1, 0));
        return { from: first.toISOString().slice(0, 10), through: last.toISOString().slice(0, 10) };
      };
      const [full, empty] = [month(2), month(3)];
      const at = (date: string, time: string) => new Date(`${date}T${time}:00Z`);
      await store.createEvent(fake.db, user.id, { title: "Dentist", dateTime: at(`${full.from.slice(0, 8)}12`, "15:00"), remindAt: null, repeat: null, input: "test" });
      await store.createEvent(fake.db, user.id, { title: "Buy stamps", dateTime: null, remindAt: null, repeat: null, input: "test" });
      const name = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
      const shown = await textActions(fake, "what's in that month", [{ type: "readEvents", ...full }]);
      const none = await textActions(fake, "what's in the next one", [{ type: "readEvents", ...empty }]);
      const ok = shown.startsWith(`${name(full.from)} to ${name(full.through)}:`) && shown.includes("Dentist") && !shown.includes("stamps") &&
        none === `Nothing from ${name(empty.from)} to ${name(empty.through)}.`;
      return ok ? undefined : `${JSON.stringify(shown)} / ${JSON.stringify(none)}`;
    },
  },
  {
    name: "a span shows a repeat each time within the look-ahead, then once, saying how it repeats (#587)",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const user = (await store.findUser(fake.db, "student"))!;
      const next = new Date(NOW.getTime() + 2 * 86_400_000);
      next.setUTCHours(15, 0, 0, 0);
      const weekday = toLocal(next, user.timeZone).getUTCDay();
      const dayName = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][weekday];
      await store.createEvent(fake.db, user.id, { title: "Gym", dateTime: next, remindAt: null, repeat: `weekly:${weekday}`, input: "test" });
      const today = toLocal(NOW, user.timeZone).toISOString().slice(0, 10);
      const later = new Date(NOW.getTime() + 90 * 86_400_000).toISOString().slice(0, 10);
      const farFrom = new Date(NOW.getTime() + 40 * 86_400_000).toISOString().slice(0, 10);
      const toLater = await textActions(fake, "anything between now and then", [{ type: "readEvents", from: today, through: later }]);
      const far = await textActions(fake, "what's in that stretch", [{ type: "readEvents", from: farFrom, through: later }]);
      const count = (text: string) => text.split("\nGym").length - 1;
      const label = `Gym (every ${dayName})`;
      const ok = count(toLater) === Math.ceil((user.lookAheadDays - 2) / 7) && toLater.includes(label) && count(far) === 1 && far.includes(label);
      return ok ? undefined : `${user.lookAheadDays} days / ${JSON.stringify(toLater)} / ${JSON.stringify(far)}`;
    },
  },
  {
    name: "a question about an item by name lists each match, a repeat with how it repeats, or says none is saved (#524)",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const user = (await store.findUser(fake.db, "student"))!;
      const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
      await store.createEvent(fake.db, user.id, { title: "Dentist", dateTime: days(40), remindAt: null, repeat: null, input: "test" });
      await store.createEvent(fake.db, user.id, { title: "Dentist cleaning", dateTime: days(15), remindAt: null, repeat: null, input: "test" });
      await store.createEvent(fake.db, user.id, { title: "Choir", dateTime: days(3), remindAt: null, repeat: "weekly:1", input: "test" });
      const ids = Object.fromEntries((fake.sqlite.prepare("SELECT id, title FROM events").all() as { id: string; title: string }[]).map((row) => [row.title, row.id]));
      const both = await textActions(fake, "when is my dentist", [{ type: "readEvents", title: "dentist", eventIds: [ids["Dentist"], ids["Dentist cleaning"]] }]);
      const choir = await textActions(fake, "what time is choir", [{ type: "readEvents", title: "choir", eventIds: [ids["Choir"]] }]);
      const none = await textActions(fake, "when is my eye doctor appt", [{ type: "readEvents", title: "eye doctor appt", eventIds: [] }]);
      const lines = both.split("\n");
      const ok = lines.length === 2 && lines[0].endsWith(": Dentist cleaning") && lines[1].endsWith(": Dentist") &&
        /: Choir \(every Monday\)$/.test(choir) &&
        none === 'Nothing called eye doctor appt is on your list. Reply "show everything" to see it all.';
      return ok ? undefined : `${JSON.stringify(both)} / ${JSON.stringify(choir)} / ${JSON.stringify(none)}`;
    },
  },
  {
    name: "a question by name that finds nothing looks again at Canvas items past 30 days (#590)",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const user = (await store.findUser(fake.db, "student"))!;
      await store.createEvent(fake.db, user.id, { title: "Bio final exam", dateTime: new Date(NOW.getTime() + 60 * 86_400_000), remindAt: null, repeat: null, input: "test" });
      fake.sqlite.exec("UPDATE events SET externalId = 'canvas:1', course = 'BSC 1010' WHERE title = 'Bio final exam'");
      const finalId = (fake.sqlite.prepare("SELECT id FROM events WHERE title = 'Bio final exam'").get() as { id: string }).id;
      // The scripted AI: the first look sees no final; the second sees only the later Canvas items and finds it.
      const asks = async (body: string, second: (seen: string[]) => Action[]) => {
        const looks: string[][] = [];
        const sent: string[] = [];
        const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
        const interpreter: Interpreter = {
          name: "scripted",
          interpret: async (_text, context) => {
            looks.push(context.events.map((event) => event.title));
            return { actions: looks.length === 1 ? [{ type: "readEvents", title: "bio final", eventIds: [] }] : second(looks.at(-1)!) };
          },
        };
        await handleIncoming({ input: "Test", from: "+15550000001", body }, { db: fake.db, interpreter, output, connects: [canvasConnect], settingsUrl, invite: (userId) => inviteTexts(fake.db, userId), joinWord: (code) => joinWord(fake.db, code) });
        return { reply: sent.join("\n"), looks };
      };
      const found = await asks("when is my bio final", () => [{ type: "readEvents", title: "bio final", eventIds: [finalId] }]);
      const notThere = await asks("when is my bio final", () => [{ type: "readEvents", title: "bio final", eventIds: [] }]);
      const ok = found.looks.length === 2 && !found.looks[0].includes("Bio final exam") && /^\["Bio final exam \(BSC 1010(, [^)]+)?\)"\]$/.test(JSON.stringify(found.looks[1])) &&
        /: Bio final exam \(BSC 1010\)$/.test(found.reply) &&
        notThere.reply.startsWith("Nothing called bio final is on your list.");
      return ok ? undefined : JSON.stringify({ found, notThere });
    },
  },
  {
    name: "a done that matches nothing looks again at Canvas items past 30 days and marks the one found (#595)",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const user = (await store.findUser(fake.db, "student"))!;
      await store.createEvent(fake.db, user.id, { title: "Research paper", dateTime: new Date(NOW.getTime() + 50 * 86_400_000), remindAt: null, repeat: null, input: "test" });
      fake.sqlite.exec("UPDATE events SET externalId = 'canvas:2', course = 'ENC 1102' WHERE title = 'Research paper'");
      const paperId = (fake.sqlite.prepare("SELECT id FROM events WHERE title = 'Research paper'").get() as { id: string }).id;
      const looks: string[][] = [];
      const sent: string[] = [];
      const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
      const interpreter: Interpreter = {
        name: "scripted",
        interpret: async (_text, context) => {
          looks.push(context.events.map((event) => event.title));
          return { actions: [looks.length === 1 ? { type: "updateEvent", eventId: null, title: "Research paper", done: true } : { type: "updateEvent", eventId: paperId, done: true }] };
        },
      };
      await handleIncoming({ input: "Test", from: "+15550000001", body: "done with the research paper" }, { db: fake.db, interpreter, output, connects: [canvasConnect], settingsUrl, invite: (userId) => inviteTexts(fake.db, userId), joinWord: (code) => joinWord(fake.db, code) });
      const row = fake.sqlite.prepare("SELECT done FROM events WHERE id = ?").get(paperId) as { done: number };
      const ok = looks.length === 2 && !looks[0].includes("Research paper") && sent.join("\n") === "Nice, Research paper done!" && row.done === 1;
      return ok ? undefined : JSON.stringify({ looks, sent, row });
    },
  },
  {
    name: "a question by name that finds only a near miss also looks at Canvas items past 30 days, and keeps what it found (#597)",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const user = (await store.findUser(fake.db, "student"))!;
      await store.createEvent(fake.db, user.id, { title: "Bio quiz", dateTime: new Date(NOW.getTime() + 5 * 86_400_000), remindAt: null, repeat: null, input: "test" });
      await store.createEvent(fake.db, user.id, { title: "Bio final exam", dateTime: new Date(NOW.getTime() + 60 * 86_400_000), remindAt: null, repeat: null, input: "test" });
      fake.sqlite.exec("UPDATE events SET externalId = 'canvas:1', course = 'BSC 1010' WHERE title = 'Bio final exam'");
      const id = (title: string) => (fake.sqlite.prepare("SELECT id FROM events WHERE title = ?").get(title) as { id: string }).id;
      const asks = async (title: string, found: string[]) => {
        let looks = 0;
        const sent: string[] = [];
        const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
        const interpreter: Interpreter = { name: "scripted", interpret: async () => ({ actions: [{ type: "readEvents", title, eventIds: ++looks === 1 ? [id("Bio quiz")] : found.map(id) }] }) };
        await handleIncoming({ input: "Test", from: "+15550000001", body: `when is my ${title}` }, { db: fake.db, interpreter, output, connects: [canvasConnect], settingsUrl, invite: (userId) => inviteTexts(fake.db, userId), joinWord: (code) => joinWord(fake.db, code) });
        return { looks, reply: sent.join("\n") };
      };
      const near = await asks("bio exam", ["Bio final exam"]);
      const exact = await asks("bio quiz", ["Bio final exam"]);
      const ok = near.looks === 2 && /Bio quiz/.test(near.reply) && /Bio final exam/.test(near.reply) && exact.looks === 1 && !/Bio final exam/.test(exact.reply);
      return ok ? undefined : JSON.stringify({ near, exact });
    },
  },
  {
    name: "a delete, remind or move of a Canvas item past 30 days changes that item, and a plain new to-do costs no second look (#596)",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const user = (await store.findUser(fake.db, "student"))!;
      await store.createEvent(fake.db, user.id, { title: "Research paper", dateTime: new Date(NOW.getTime() + 50 * 86_400_000), remindAt: null, repeat: null, input: "test" });
      fake.sqlite.exec("UPDATE events SET externalId = 'canvas:2', course = 'ENC 1102' WHERE title = 'Research paper'");
      const paperId = (fake.sqlite.prepare("SELECT id FROM events WHERE title = 'Research paper'").get() as { id: string }).id;
      const run = async (body: string, first: Action, second: Action) => {
        let looks = 0;
        const sent: string[] = [];
        const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
        const interpreter: Interpreter = { name: "scripted", interpret: async () => ({ actions: [++looks === 1 ? first : second] }) };
        await handleIncoming({ input: "Test", from: "+15550000001", body }, { db: fake.db, interpreter, output, connects: [canvasConnect], settingsUrl, invite: (userId) => inviteTexts(fake.db, userId), joinWord: (code) => joinWord(fake.db, code) });
        return { looks, reply: sent.join("\n") };
      };
      const moved = await run("move my research paper to 4pm", { type: "createEvent", title: "Research paper", localDateTime: "2026-12-17T16:00" }, { type: "updateEvent", eventId: paperId, localDateTime: "2027-02-05T16:00" });
      const stillOne = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM events WHERE title LIKE 'Research paper%'").get() as { n: number }).n;
      const deleted = await run("delete my research paper", { type: "deleteEvent", eventId: null, title: "Research paper" }, { type: "deleteEvent", eventId: paperId });
      const hidden = fake.sqlite.prepare("SELECT COUNT(*) AS n FROM events WHERE id = ?").get(paperId) as { n: number };
      const plain = await run("buy stamps", { type: "createEvent", title: "Buy stamps" }, { type: "createEvent", title: "never" });
      const ok = moved.looks === 2 && /Updated/.test(moved.reply) && stillOne === 1 && deleted.looks === 2 && /Hidden|Deleted|hid/i.test(deleted.reply) && plain.looks === 1 && /Added: To do: Buy stamps/.test(plain.reply);
      return ok ? undefined : JSON.stringify({ moved, stillOne, deleted, hidden, plain });
    },
  },
  {
    // #527, #1385: PAUSE stops the daily list and reminders until RESUME, which starts at the next list time, never a missed one right away.
    name: "PAUSE stops the daily list and reminders; RESUME starts them, the list at its next time",
    async run() {
      const fake = fakeD1();
      await textActions(fake, "dentist fri", [{ type: "createEvent", title: "Dentist" }]);
      const user = () => fake.sqlite.prepare("SELECT pausedAt, nextSendAt FROM users").get() as { pausedAt: string | null; nextSendAt: string | null };
      fake.sqlite.exec("UPDATE users SET nextSendAt = '2000-01-01T00:00:00.000Z'"); // a list that's due
      const paused = await textActions(fake, "Pause updates until further notice", [{ type: "createEvent", title: "Pause updates" }]);
      const dueWhilePaused = (await store.claimDueDigests(fake.db, new Date(), new Date(0))).length;
      fake.sqlite.exec("UPDATE users SET nextSendAt = NULL");
      const unscheduledWhilePaused = (await store.listUnscheduledUsers(fake.db)).length;
      const added = await textActions(fake, "remind me gym", [{ type: "createEvent", title: "Gym", localDateTime: "2099-01-05T15:00", remind: "early" }]);
      const sent: string[] = [];
      const remind = async () => {
        fake.sqlite.exec(`UPDATE events SET remindAt = '${new Date().toISOString()}' WHERE title = 'Gym' AND remindedAt IS NULL`);
        await sendDueReminders({ db: fake.db, outputs: { Test: { name: "Test", send: async (_address, body) => (sent.push(body), { id: "test" }) } }, now: new Date(Date.now() + 1000) });
        return sent.length;
      };
      const remindedWhilePaused = await remind();
      const resumed = await textActions(fake, "resume", [{ type: "createEvent", title: "Resume" }]);
      const after = user();
      const missedComesLate = await remind();
      fake.sqlite.exec("UPDATE events SET remindedAt = NULL");
      const remindedAfter = await remind();
      await textActions(fake, "pause", []);
      await textActions(fake, "start", []);
      const startedAgain = user().pausedAt;
      const dueNow = (await store.claimDueDigests(fake.db, new Date(), new Date(0))).length;
      const dueIn2Days = (await store.claimDueDigests(fake.db, new Date(Date.now() + 2 * 86_400_000), new Date(0))).length;
      const ok = paused === "Paused. No lists or reminders until you text RESUME." && added.endsWith("Gym. You're paused. Text RESUME to get your list and reminders.") &&
        remindedWhilePaused === 0 && missedComesLate === 0 && remindedAfter === 1 && startedAgain === null && dueWhilePaused === 0 && unscheduledWhilePaused === 0 &&
        /^Resumed\. Your reminders are back on, and your list comes again (today|tomorrow) at \d{1,2}:\d\d [AP]M\.$/.test(resumed) && after.pausedAt === null &&
        after.nextSendAt! > new Date().toISOString() && dueNow === 0 && dueIn2Days === 1;
      return ok ? undefined : JSON.stringify({ paused, added, remindedWhilePaused, missedComesLate, remindedAfter, startedAgain, dueWhilePaused, unscheduledWhilePaused, resumed, after, dueNow, dueIn2Days });
    },
  },
  {
    // #528: a phone's app texting its invite link gets no reply and no AI, whoever sent it; a link with words, or an
    // ordinary link, is read as usual.
    name: "a text that is only an invite link gets no reply",
    async run() {
      const fake = fakeD1();
      const add = [{ type: "createEvent", title: "Menu" }] satisfies Action[]; // what the AI would do, if asked
      const bare = await textActions(fake, "https://example.app/invite/abc123", add);
      const again = await textActions(fake, "  https://example.app/join?invite=Zx9  ", add);
      const words = await textActions(fakeD1(), "come join us https://example.app/invite/abc123", add);
      const plain = await textActions(fakeD1(), "https://example.com/menu", add);
      // #738: the same app's follow-up, within a minute, gets no reply either; the same text on its own does.
      const fresh = fakeD1();
      await textActions(fresh, "https://example.app/invite/zzz", add);
      const followUp = await textActions(fresh, "ok this is cute", add);
      const alone = await textActions(fakeD1(), "ok this is cute", add);
      const ok = bare === "" && again === "" && words !== "" && plain !== "" && followUp === "" && alone !== "";
      return ok ? undefined : JSON.stringify({ bare, again, words, plain, followUp, alone });
    },
  },
  {
    name: "\"completed to do\" marks the one to-do done or asks which; a done for a name never sent isn't a win (#598)",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const done = (title: string) => textActions(fake, `completed ${title}`, [{ type: "updateEvent", eventId: null, title, done: true }]);
      const todo = (title: string) => textActions(fake, title, [{ type: "createEvent", title }]);
      await todo("Ask kristi");
      const one = await done("To do");
      const left = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM events WHERE dateTime IS NULL").get() as { n: number }).n;
      await todo("Buy stamps");
      await todo("Call bank");
      const several = await done("to-do");
      const listWord = await done("to do list"); // #601
      // A past item: the reply that added it named it, then it passed and was deleted.
      await textActions(fake, "bio lab fri", [{ type: "createEvent", title: "Bio lab", localDateTime: "2030-01-04T23:59", allDay: true }]);
      fake.sqlite.exec("DELETE FROM events WHERE title = 'Bio lab'");
      const past = await done("Bio lab");
      const never = await done("Gym");
      const again = await done("Gym");
      const ok = one === "Nice, Ask kristi done!" && left === 0 &&
        several === 'Which one? Your to-dos:\n- Buy stamps\n- Call bank\nReply "done" and its name.' && listWord === several &&
        past === "Nice, Bio lab done!" && never === "Nothing called Gym is on your list." && again === never;
      return ok ? undefined : JSON.stringify({ one, left, several, listWord, past, never, again });
    },
  },
  {
    // A stray tick in Canvas's planner never hides a deadline (decided 2026-10-29); graded is done, like legacy
    // (2026-11-01). A teacher's redo request reopens an item, even one the student texted done.
    name: "submitted, excused or graded is done; a tick isn't; a redo request reopens even a texted done",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      const base = { plannable_type: "assignment", plannable_date: inDays(2), course_id: 7 };
      let redo = false;
      fakeCanvasApi(() => [
        { ...base, plannable_id: 11, plannable: { title: "Ticked" }, submissions: { submitted: false }, planner_override: { marked_complete: true } },
        { ...base, plannable_id: 12, plannable: { title: "Graded" }, submissions: { submitted: false, graded: true } },
        { ...base, plannable_id: 13, plannable: { title: "Excused" }, submissions: { submitted: false, excused: true } },
        { ...base, plannable_id: 14, plannable: { title: "Redo" }, submissions: { submitted: true, redo_request: redo } },
        { ...base, plannable_id: 15, plannable: { title: "Texted done" }, submissions: { submitted: false, redo_request: redo } },
      ]);
      await pull(fake.db, "student", NOW);
      fake.sqlite.exec("UPDATE events SET done = 1 WHERE externalId = 'assignment:15'"); // the student texted "done"
      const doneOf = () => Object.fromEntries(pulledRows(fake).map((row) => [row.title, row.done]));
      const first = doneOf();
      redo = true;
      await pull(fake.db, "student", NOW);
      const after = doneOf();
      const ok = JSON.stringify(first) === JSON.stringify({ Ticked: 0, Graded: 1, Excused: 1, Redo: 1, "Texted done": 1 }) &&
        after.Redo === 0 && after["Texted done"] === 0 && after.Excused === 1;
      return ok ? undefined : `first ${JSON.stringify(first)}, after redo ${JSON.stringify(after)}`;
    },
  },
  {
    name: "the AI sees texted events at any date but Canvas items only for the next 30 days",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + 30 * 60_000));
      fakeCanvasApi(() => [...PLANNER, { ...PLANNER[0], plannable_id: 50, plannable_date: inDays(45), plannable: { title: "Final paper" } }]);
      await pull(fake.db, "student", NOW);
      fake.sqlite.exec(`INSERT INTO events (id, userId, title, dateTime, input) VALUES ('far', 'student', 'Thanksgiving', '${inDays(60)}', 'Bandwidth')`);
      const titles = (await store.listEvents(fake.db, "student", new Date(0), undefined, { pulledUntil: new Date(NOW.getTime() + 30 * 86_400_000) })).map((e) => e.title);
      const all = (await store.listEvents(fake.db, "student", NOW)).map((e) => e.title);
      const ok = titles.includes("Thanksgiving") && !titles.includes("Final paper") && titles.includes("Essay 2") && all.includes("Final paper");
      return ok ? undefined : `AI sees ${JSON.stringify(titles)}; everything ${JSON.stringify(all)}`;
    },
  },
  {
    // Not Canvas, but this file has the reply harness. A new greeting or name shows the opener next to the old one, so a
    // wrong reading ("good morning sunshine" split into a greeting and a name) is caught right away (decided 2026-10-30).
    name: "a new greeting and name reply with the list's new opener and the one it replaces",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      fake.sqlite.exec(`UPDATE users SET name = 'Sam'`);
      const reply = await textActions(fake, "greet me with good morning sunshine!", [{ type: "updateUser", changes: { greeting: "Good morning", name: "Sunshine" } }]);
      const saved = fake.sqlite.prepare("SELECT greeting, name, featuresUsed FROM users").get() as { greeting: string; name: string; featuresUsed: string };
      const ok =
        reply === `Your lists will start: "Good morning Sunshine, here's your next 7 days:" (was "Good morning Sam")
It changes with your list's time, like "Good evening" at night.` &&
        saved.greeting === null && saved.name === "Sunshine" && JSON.parse(saved.featuresUsed).includes("name");
      return ok ? undefined : `${JSON.stringify(reply)} ${JSON.stringify(saved)}`;
    },
  },
  {
    // A slur or strong profanity is never texted in a name or greeting (decided 2026-11-06, after a moved student's saved
    // name held one): one texted in isn't saved, and one saved before the check is left out of the list.
    name: "a name or greeting with a slur or strong profanity isn't saved or texted",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      fake.sqlite.exec(`UPDATE users SET name = 'Sam'`);
      const reply = await textActions(fake, "call me b!tchhh and greet me with f u c k", [{ type: "updateUser", changes: { name: "B!tchhh", greeting: "F u c k" } }]);
      const saved = fake.sqlite.prepare("SELECT greeting, name FROM users").get() as { greeting: string | null; name: string };
      fake.sqlite.exec(`UPDATE users SET name = 'BITCH', greeting = 'Yo'`);
      const { body } = await buildDigest(fake.db, (await store.findUser(fake.db, "student"))!, NOW, { withTip: true });
      const ok =
        reply === `I can't use that name. Text "call me" and another one.\nI can't use that greeting. Text "greet me with" and another one.` &&
        saved.name === "Sam" && saved.greeting === null && body.startsWith("Yo, ");
      return ok ? undefined : `reply ${JSON.stringify(reply)}, saved ${JSON.stringify(saved)}, list ${JSON.stringify(body.split("\n")[0])}`;
    },
  },
  {
    // Greetings up to 5 words, names still up to 3, both 30 characters at most (Mr. Levine, 2026-11-13).
    name: "a greeting can be up to 5 words and a name up to 3",
    async run() {
      const results = {
        fourWords: shortWords("du bist gut genug!", GREETING_WORDS),
        fiveWords: shortWords("have a good day friend", GREETING_WORDS),
        sixWords: shortWords("have a very good day friend", GREETING_WORDS),
        tooLong: shortWords("wonderful marvelous fantastic day", GREETING_WORDS),
        nameFour: shortWords("mary jo ann lee"),
        nameThree: shortWords("mary jo ann"),
      };
      const ok =
        results.fourWords === "du bist gut genug" && results.fiveWords === "have a good day friend" && !results.sixWords &&
        !results.tooLong && !results.nameFour && results.nameThree === "mary jo ann";
      return ok ? undefined : JSON.stringify(results);
    },
  },
  {
    // "Good morning" picked by hand is saved as no greeting, so a list moved to the evening says "Good evening" (2026-10-30).
    name: "a time-of-day greeting follows the send time when the list moves",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const reply = await textActions(fake, "greet me with good morning", [{ type: "updateUser", changes: { greeting: "Good morning" } }]);
      const saved = (fake.sqlite.prepare("SELECT greeting FROM users").get() as { greeting: string | null }).greeting;
      await textActions(fake, "send my list at 6pm", [{ type: "updateUser", changes: { sendTime: "18:00" } }]);
      const { body } = await buildDigest(fake.db, (await store.findUser(fake.db, "student"))!, NOW, { withTip: true });
      const ok =
        reply === `Your lists will start: "Good morning, here's your next 7 days:"
It changes with your list's time, like "Good evening" at night.` &&
        saved === null && body.startsWith("Good evening, ");
      return ok ? undefined : `reply ${JSON.stringify(reply)}, saved ${saved}, list ${JSON.stringify(body)}`;
    },
  },
  {
    // Not Canvas, but this file has the reply harness. The time zone puts the student at midday, whenever it runs.
    name: "an event later today, after the list went out, gets only its reminder time; one before tomorrow's list also gets the list offer",
    async run() {
      const offset = NOW.getUTCHours() - 12;
      const timeZone = offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "+" : "-"}${Math.abs(offset)}`;
      const reply = async (sendTime: string, localDateTime: string) => {
        const fake = fakeD1();
        await connected(fake, new Date(NOW.getTime() + HOUR));
        fake.sqlite.exec(`UPDATE users SET sendTime = '${sendTime}', timeZone = '${timeZone}'`);
        return textActions(fake, "an event", [{ type: "createEvent", title: "Meet Sam", localDateTime }]);
      };
      const today = localDate(NOW, timeZone);
      const tomorrow = localDate(new Date(NOW.getTime() + 24 * HOUR), timeZone);
      const later = await reply("05:00", `${today}T17:00`);
      const early = await reply("08:00", `${tomorrow}T06:00`);
      const ok =
        later.endsWith(":00 PM: Meet Sam\nI'll text you at 4:00 PM.") &&
        early.endsWith(`Meet Sam\nThat's before your 8:00 AM list, so I'll text you at 5:00 AM. Or reply "send my list at 5am".`);
      return ok ? undefined : `${JSON.stringify(later)}; ${JSON.stringify(early)}`;
    },
  },
  {
    // Mr. Levine's admin park (2026-11-10): only a genuine Cloudflare Access sign-in for this app opens it.
    name: "the park opens only with a genuine, current Access token for its own app, and shows counts only",
    async run() {
      const fake = fakeD1();
      fake.sqlite.exec(`
        INSERT INTO users (id, name) VALUES ('old', 'Secret Name');
        INSERT INTO users (id, createdAt) VALUES ('new', '${new Date(NOW.getTime() - HOUR).toISOString()}');
        INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES
          ('d1', 'old', 'out', 'digest', 'Test', 'Essay due', 'sent', '${new Date(NOW.getTime() - HOUR).toISOString()}'),
          ('t1', 'new', 'in', 'text', 'Test', 'dentist tues', 'received', '${new Date(NOW.getTime() - HOUR).toISOString()}');
        INSERT INTO reportLog (school, date, messageId) VALUES ('rvsu.instructure.com', '${reportDue(NOW)}', 'sent');
      `);
      // A Canvas item done before its time passed is a deadline met (the Help floor); one not done isn't.
      fake.sqlite.exec(`INSERT INTO events (id, userId, title, dateTime, input, done, externalId) VALUES
        ('e1', 'old', 'Quiz', '${new Date(NOW.getTime() - HOUR).toISOString()}', 'canvas', 1, 'quiz:1'),
        ('e2', 'old', 'Essay', '${new Date(NOW.getTime() - HOUR).toISOString()}', 'canvas', 0, 'assignment:2');`);
      await store.deletePastEvents(fake.db, NOW);
      const teamDomain = "team.cloudflareaccess.com";
      const aud = "park-aud";
      const pair = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
      const other = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
      const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1" };
      globalThis.fetch = (async (url: string) => (url === `https://${teamDomain}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : new Response("no", { status: 404 }))) as typeof fetch;
      const b64 = (data: string | ArrayBuffer) => Buffer.from(typeof data === "string" ? data : new Uint8Array(data)).toString("base64url");
      const sign = async (claims: object, key = pair.privateKey) => {
        const unsigned = `${b64(JSON.stringify({ alg: "RS256", kid: "k1" }))}.${b64(JSON.stringify(claims))}`;
        return `${unsigned}.${b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)))}`;
      };
      const exp = Math.floor(Date.now() / 1000) + 600;
      const good = { aud: [aud], iss: `https://${teamDomain}`, exp, email: "admin@example.com" };
      const visit = async (token?: string, local = false) => {
        const request = new Request("https://app.mytextmate.com/park", { headers: token ? { "Cf-Access-Jwt-Assertion": token } : {} });
        const response = await parkPage(request, { db: fake.db, now: NOW, access: { teamDomain, aud, local } });
        return { status: response?.status, body: (await response?.text()) ?? "" };
      };
      const none = await visit();
      const forged = await visit(await sign(good, other.privateKey));
      const otherApp = await visit(await sign({ ...good, aud: ["another-app"] }));
      const expired = await visit(await sign({ ...good, exp: Math.floor(Date.now() / 1000) - 10 }));
      const open = await visit(await sign(good));
      const unset = await parkPage(new Request("https://app.mytextmate.com/park", { headers: { "Cf-Access-Jwt-Assertion": await sign(good) } }), { db: fake.db, now: NOW, access: {} });
      const local = await visit(undefined, true);
      const data = JSON.parse(open.body.match(/const DATA = (\{.*?\});\n/)?.[1] ?? "{}");
      const news = await parkPage(new Request(`https://app.mytextmate.com/park/data?since=${new Date(NOW.getTime() - 2 * HOUR).toISOString()}`), { db: fake.db, now: NOW, access: { local: true } });
      const newsData = (await news?.json()) as { live?: { reach: number }; full?: unknown } | undefined;
      const counts = {
        reach: data.live?.reach,
        deadlinesMet: data.full?.deadlinesMet,
        stalled: (data.live?.jobs ?? []).filter((job: { stalled: boolean }) => job.stalled).length,
      };
      const ok =
        [none, forged, otherApp, expired].every((visit) => visit.status === 404) &&
        unset?.status === 404 &&
        open.status === 200 && local.status === 200 &&
        counts.reach === 1 && counts.deadlinesMet === 1 && counts.stalled === 0 &&
        newsData?.live?.reach === 1 && newsData.full === undefined &&
        !open.body.includes("Secret Name") && !open.body.includes("Essay due") && !open.body.includes("dentist") &&
        (await parkPage(new Request("https://app.mytextmate.com/other"), { db: fake.db, now: NOW, access: { local: true } })) === null;
      return ok ? undefined : JSON.stringify({ none: none.status, forged: forged.status, otherApp: otherApp.status, expired: expired.status, open: open.status, unset: unset?.status, local: local.status, counts });
    },
  },
  {
    // Mr. Levine, 2026-11-14: a text is never lost and never needs resending. With the AI down it stays pending, is
    // tried again each minute, gets one "running slow" note after 2 minutes, and is then handled as of when it was sent.
    name: "a text the AI couldn't read stays pending, gets one note, and is handled later as of when it was sent",
    async run() {
      const fake = fakeD1();
      const sent: string[] = [];
      const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
      const down: Interpreter = { name: "down", interpret: async () => { throw new Error("no answer"); } };
      let localNow: Date | undefined;
      const up: Interpreter = { name: "up", interpret: async (_text, context) => ((localNow = context.localNow), { actions: [{ type: "createEvent", title: "Dentist", localDateTime: null } as unknown as Action] }) };
      const message = { input: "Test", from: "+15550000009", body: "dentist", messageId: "bw-1" };
      const threw = await handleIncoming(message, { db: fake.db, interpreter: down, output }).then(() => false, (error) => error instanceof AiDown);
      await handleIncoming(message, { db: fake.db, interpreter: up, output }); // the queue hands it over twice: dropped
      const saved = fake.sqlite.prepare("SELECT id, actions, createdAt FROM messages WHERE direction = 'in'").all() as { id: string; actions: string | null; createdAt: string }[];
      const at = new Date(saved[0].createdAt);
      const tries: string[][] = [];
      const sweep = (minutes: number) => sweepPendingTexts({ db: fake.db, outputs: { Test: output }, now: new Date(at.getTime() + minutes * 60_000), retry: async (ids) => void tries.push(ids) });
      await sweep(1); // tried again, no note yet
      const quiet = sent.length === 0 && tries.length === 1 && tries[0][0] === saved[0].id;
      await sweep(2); // the note, and the last try is still running
      await sweep(3);
      const noted = sent.join() === SLOW_TEXT && tries.length === 1;
      await sweep(7); // that try stopped: another
      const [pending] = await store.listPendingTexts(fake.db, saved[0].id);
      await handleIncoming({ input: pending.input, from: pending.address, body: pending.body }, { db: fake.db, interpreter: up, output, retry: { textId: pending.id, at: pending.createdAt, isNew: pending.isNew } });
      await sweep(8);
      const after = fake.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in'").all() as { actions: string }[];
      const left = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM pendingTexts").get() as { n: number }).n;
      const events = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
      const ok =
        threw && saved.length === 1 && saved[0].actions === null && quiet && noted && tries.length === 2 &&
        after.length === 1 && after[0].actions === "createEvent" && left === 0 && events === 1 &&
        sent.length === 3 && sent[2].includes("Added: To do: Dentist") && // the welcome, then the answer, as separate texts (2026-11-19)
        Math.abs(localNow!.getTime() - toLocal(at, "America/New_York").getTime()) < 1000;
      return ok ? undefined : JSON.stringify({ threw, saved, quiet, noted, tries, after, left, events, sent, localNow });
    },
  },
  {
    // A text that stopped after its changes began is never run again (they'd apply twice), and one not handled in 24
    // hours is given up on: both are flagged for /reflect, and the person is told.
    name: "a text that stopped mid-change is flagged, not rerun; one unhandled for 24 hours is given up with an apology",
    async run() {
      const fake = fakeD1();
      const sent: string[] = [];
      const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
      const down: Interpreter = { name: "down", interpret: async () => { throw new Error("no answer"); } };
      await handleIncoming({ input: "Test", from: "+15550000008", body: "dentist tues" }, { db: fake.db, interpreter: down, output }).catch(() => undefined);
      await handleIncoming({ input: "Test", from: "+15550000007", body: "gym wed" }, { db: fake.db, interpreter: down, output }).catch(() => undefined);
      const rows = fake.sqlite.prepare("SELECT id, createdAt FROM messages WHERE direction = 'in' ORDER BY body").all() as { id: string; createdAt: string }[];
      fake.sqlite.prepare("UPDATE pendingTexts SET applying = 1, tryAt = ? WHERE id = ?").run(rows[0].createdAt, rows[0].id);
      fake.sqlite.prepare("UPDATE pendingTexts SET notedAt = ? WHERE id = ?").run(rows[1].createdAt, rows[1].id);
      const tries: string[][] = [];
      const sweep = (minutes: number) => sweepPendingTexts({ db: fake.db, outputs: { Test: output }, now: new Date(new Date(rows[0].createdAt).getTime() + minutes * 60_000), retry: async (ids) => void tries.push(ids) });
      await sweep(6);
      const broke = sent.length === 1 && /^Sorry, something went wrong with the text you sent \w{3}, \w{3} \d+, \d+:\d\d [AP]M\. Reply "what's coming up" to check your list\.$/.test(sent[0]) && tries.flat().join() === rows[1].id;
      await sweep(24 * 60 + 1);
      const after = fake.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in' ORDER BY body").all() as { actions: string }[];
      const left = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM pendingTexts").get() as { n: number }).n;
      const ok = broke && after.map((row) => row.actions).join() === "broke,gaveUp" && left === 0 && sent.length === 2 && /^Sorry, MyTextMate couldn't handle the text you sent .+ [AP]M\. Please send it again\.$/.test(sent[1]);
      return ok ? undefined : JSON.stringify({ sent, tries, after, left });
    },
  },
  {
    // Reflect 2026-11-12: a 4:30 AM workout set to repeat with an 8 AM list got no word that the list comes too late.
    name: "a weekly repeat before the list time gets the \"That's before your list\" line; one after it doesn't",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const day = localDate(new Date(NOW.getTime() + 2 * 86_400_000), "America/New_York");
      const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
      const early = await textActions(fake, "workout every week 4:30am", [{ type: "createEvent", title: "Workout", localDateTime: `${day}T04:30`, repeat: `weekly:${weekday}` }]);
      const late = await textActions(fake, "gym every week 9am", [{ type: "createEvent", title: "Gym", localDateTime: `${day}T09:00`, repeat: `weekly:${weekday}` }]);
      const biweekly = await textActions(fake, "run every other week 7am", [{ type: "createEvent", title: "Run", localDateTime: `${day}T07:00`, repeat: `biweekly:${weekday}` }]);
      const ok =
        early.endsWith(`.\nThat's before your 8:00 AM list. Reply "remind me about workout".`) &&
        !late.includes("before your") &&
        biweekly.endsWith(`.\nThat's before your 8:00 AM list. Reply "remind me about run" or "send my list at 6am".`);
      return ok ? undefined : JSON.stringify({ early, late, biweekly });
    },
  },
  {
    // Reflect 2026-11-12: "delete tuesday lara" added an event. Nothing is added; the reply lists that day.
    name: "deleting something not on the list adds nothing, and the reply lists that day",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const day = localDate(new Date(NOW.getTime() + 2 * 86_400_000), "America/New_York");
      const empty = localDate(new Date(NOW.getTime() + 3 * 86_400_000), "America/New_York");
      fake.sqlite
        .prepare("INSERT INTO events (id, userId, title, dateTime, input) VALUES ('pizza', 'student', 'Ferro Pizza Tamarac', ?, 'Bandwidth')")
        .run(localToUtc(`${day}T15:30`, "America/New_York").toISOString());
      const thisYear = localDate(NOW, "America/New_York").slice(0, 4);
      const name = (date: string) => formatDayForUser(localToUtc(`${date}T12:00`, "America/New_York"), "America/New_York", date.slice(0, 4) > thisYear);
      const listed = await textActions(fake, "delete lara", [{ type: "deleteEvent", eventId: null, title: "Lara", localDate: day }]);
      const clear = await textActions(fake, "delete lara", [{ type: "deleteEvent", eventId: null, title: "Lara", localDate: empty }]);
      const undated = await textActions(fake, "delete lara", [{ type: "deleteEvent", eventId: null, title: "Lara" }]);
      const events = (fake.sqlite.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
      const ok =
        listed === `Nothing called Lara on ${name(day)}. That day: 3:30 PM Ferro Pizza Tamarac.` &&
        clear === `Nothing called Lara on ${name(empty)}, and nothing else is on that day.` &&
        undated === "Nothing called Lara is on your list." &&
        events === 1;
      return ok ? undefined : JSON.stringify({ listed, clear, undated, events });
    },
  },
  {
    // Reflect 2026-11-15: a pasted date that passed days ago was saved a year ahead, and the reply showed no year.
    name: "a date that passed is left off and the reply says so; a date in a later year shows its year",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const sent: string[] = [];
      const output: Output = { name: "Test", send: async (_address, reply) => (sent.push(reply), { id: "test" }) };
      const gone = localDate(new Date(NOW.getTime() - 2 * 86_400_000), "America/New_York");
      const nextYear = `${Number(localDate(NOW, "America/New_York").slice(0, 4)) + 1}-06-12T15:00`;
      const interpreter: Interpreter = {
        name: "scripted",
        interpret: async () => ({ actions: [{ type: "createEvent", title: "Book club", localDateTime: nextYear }], passed: [gone] }),
      };
      await handleIncoming({ input: "Test", from: "+15550000001", body: "hair cut, book club" }, { db: fake.db, interpreter, output });
      const at = localToUtc(nextYear, "America/New_York");
      const goneName = formatDayForUser(localToUtc(`${gone}T12:00`, "America/New_York"), "America/New_York");
      const expected = `Added: ${formatForUser(at, "America/New_York", true)}: Book club\n${goneName} already passed, so I left it off.`;
      const actions = (fake.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in'").get() as { actions: string }).actions;
      const ok = sent.length === 1 && sent[0].startsWith(expected) && /, \d{4}, 3:00 PM: Book club/.test(sent[0]) && actions === "createEvent,passed";
      return ok ? undefined : JSON.stringify({ sent, expected, actions });
    },
  },
  {
    // Mr. Levine, 2026-11-20: a capped list ends 'Reply MORE', and MORE shows only what it left off, with no heading; a
    // second MORE has nothing left. The settings line ends a MORE reply, once ever, shared with the settings tip (it ended
    // a "what's coming up" after a capped list, reflect 2026-11-15).
    name: "MORE shows only what the last list left off, then says that's everything; the settings line ends it once ever",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      for (const [id, title, days] of [["e1", "Essay", 1], ["e2", "Lab report", 2], ["e3", "Reading", 3]] as const) {
        fake.sqlite.prepare("INSERT INTO events (id, userId, title, dateTime, input) VALUES (?, 'student', ?, ?, 'Bandwidth')").run(id, title, new Date(NOW.getTime() + days * 86_400_000).toISOString());
      }
      fake.sqlite.prepare("UPDATE users SET listIds = '[\"e1\"]' WHERE id = 'student'").run(); // the daily list showed only the essay
      const more = await textActions(fake, "More", []);
      const again = await textActions(fake, "MORE", []);
      const shown = (fake.sqlite.prepare("SELECT tipsShown FROM users WHERE id = 'student'").get() as { tipsShown: string }).tipsShown;
      const actions = (fake.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in' ORDER BY createdAt LIMIT 1").get() as { actions: string }).actions;
      // Someone who already saw the settings tip never gets the line.
      const other = fakeD1();
      await connected(other, new Date(NOW.getTime() + HOUR));
      other.sqlite.prepare("INSERT INTO events (id, userId, title, dateTime, input) VALUES ('x', 'student', 'Quiz', ?, 'Bandwidth')").run(new Date(NOW.getTime() + 86_400_000).toISOString());
      other.sqlite.prepare("UPDATE users SET tipsShown = '[\"settings\"]' WHERE id = 'student'").run();
      const seen = await textActions(other, "more", []);
      const capped = digestText({ upcoming: [], todos: [1, 2, 3].map((n) => ({ id: String(n), title: `T${n}`, dateTime: null }) as StoredEvent), timeZone: "America/New_York", days: 7, now: NOW, hello: "Hi", maxItems: 1 });
      const ok =
        !more.includes("Essay") && more.includes("Lab report") && more.includes("Reading") && !more.startsWith("Next") &&
        more.endsWith(`\n\n${MORE_EACH_DAY_TIP}`) && again === "That's everything for the next 7 days." &&
        JSON.parse(shown).includes("settings") && actions === "more" && seen.includes("Quiz") && !seen.includes(MORE_EACH_DAY_TIP) &&
        capped.endsWith("+2 more. Reply MORE to see them.");
      return ok ? undefined : JSON.stringify({ more, again, shown, actions, seen, capped });
    },
  },
  {
    // Reflect Nov 19 slice 6: "Send my list at 7am" from someone whose list already came at 7 got no reply. A setting
    // texted to the value it already has says so, beside any real change, and a settings reply is never empty.
    name: "a setting texted to the value it already has says so, beside any real change, and a settings reply is never empty",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      fake.sqlite.prepare("UPDATE users SET sendTime = '07:00' WHERE id = 'student'").run();
      const same = await textActions(fake, "Send my list at 7am", [{ type: "updateUser", changes: { sendTime: "07:00" } }]);
      const mixed = await textActions(fake, "7am and 10 items", [{ type: "updateUser", changes: { sendTime: "07:00", maxItems: 10 } }]);
      const defaults = await textActions(fake, "6 items", [{ type: "updateUser", changes: { maxItems: 10 } }]); // now 10, so the same again
      const nothing = await textActions(fake, "change my settings", [{ type: "updateUser", changes: {} }]);
      const ok =
        same === "Your list already comes at 7:00 AM." &&
        mixed === "Settings updated: up to 10 items a day\nYour list already comes at 7:00 AM." &&
        defaults === "Already set: up to 10 items a day." &&
        nothing === "Your list already comes at 7:00 AM.";
      return ok ? undefined : JSON.stringify({ same, mixed, defaults, nothing });
    },
  },
  {
    // Reflect 2026-11-23: "7am", 3 minutes after 'Canvas is connected! ... Text "send my list at 7am"', became an event
    // named "7am" with a reminder at 6 AM. A text that's only a time, right after a text that offers a list time, asks
    // for the list at that time. Not after any other text, nor 10 minutes later.
    name: "a bare time right after a list-time offer reads as \"send my list at\" that time",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const seen: string[] = [];
      const output: Output = { name: "Test", send: async () => ({ id: "test" }) };
      const interpreter: Interpreter = { name: "spy", interpret: async (typed) => (seen.push(typed), { actions: [] }) };
      const textAt = (body: string) =>
        handleIncoming({ input: "Test", from: "+15550000001", body }, { db: fake.db, interpreter, output, connects: [canvasConnect], settingsUrl });
      const ours = (body: string, minutesAgo: number) =>
        fake.sqlite
          .prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES (?, 'student', 'out', 'notice', 'Test', ?, 'sent', ?)")
          .run(crypto.randomUUID(), body, new Date(Date.now() - minutesAgo * 60_000).toISOString());
      ours('Canvas is connected! Your deadlines come every day at 8:00 AM. Want a different time? Text "send my list at 7am".', 3);
      await textAt("7am");
      fake.sqlite.exec("DELETE FROM messages");
      ours("Added: Fri, Nov 27: Essay", 3);
      await textAt("7am");
      fake.sqlite.exec("DELETE FROM messages");
      ours('Canvas is connected! Want a different time? Text "send my list at 7am".', 12);
      await textAt("6:30 am");
      const want = ["send my list at 7am", "7am", "6:30 am"];
      return JSON.stringify(seen) === JSON.stringify(want) ? undefined : `the AI saw ${JSON.stringify(seen)}`;
    },
  },
  {
    // Reflect Nov 19 slice 2: a first "assignments" became a to-do named "Assignments", and "my canvas assignments" then
    // showed it. A short ask for assignments from someone without working Canvas gets the Canvas link, without the AI;
    // a dated item to save still goes to the AI, and so does an ask from a student whose Canvas works.
    name: "a short ask for Canvas assignments without working Canvas gets the link",
    async run() {
      const fake = fakeD1();
      const first = await text(fake, "assignments");
      fake.sqlite.exec("DELETE FROM links"); // past the 2 minutes in which a repeat ask gets nothing
      const ask = await text(fake, "my canvas assignments");
      const dated = await text(fake, "assignment 3 due fri");
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const working = await textActions(fake, "my assignments", [{ type: "readEvents" }]);
      const ok =
        first.startsWith("Welcome to MyTextMate!") && first.includes("/canvas/") && !first.includes("Added") &&
        ask.startsWith("Connect Canvas here.") &&
        !dated.includes("/canvas/") &&
        !working.includes("/canvas/");
      return ok ? undefined : JSON.stringify({ first, ask, dated, working });
    },
  },
  {
    // Reflect Nov 19 slice 7: "remind me later tonight" about an all-day item due today got "It's on your list for today"
    // after the morning list. A named time on an all-day item is a real reminder.
    name: "a named reminder time on an all-day item is saved and said",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const later = new Date(NOW.getTime() + 2 * HOUR);
      const day = toLocal(later, "America/New_York").toISOString().slice(0, 10);
      const at = toLocal(later, "America/New_York").toISOString().slice(0, 16);
      fake.sqlite
        .prepare("INSERT INTO events (id, userId, title, dateTime, input, allDay) VALUES ('lab', 'student', 'Lab writeup', ?, 'Bandwidth', 1)")
        .run(localToUtc(`${day}T23:59`, "America/New_York").toISOString());
      const reply = await textActions(fake, "remind me later tonight about the lab writeup", [{ type: "updateEvent", eventId: "lab", remind: { at } }]);
      const row = fake.sqlite.prepare("SELECT remindAt FROM events WHERE id = 'lab'").get() as { remindAt: string | null };
      const ok = row.remindAt === localToUtc(at, "America/New_York").toISOString() && /: Lab writeup\. I'll text you at \d+:\d\d [AP]M\.$/.test(reply);
      return ok ? undefined : JSON.stringify({ row, reply });
    },
  },
  {
    // Mr. Levine, 2026-11-23: "no game night Dec 3" became a to-do. Skipping one time keeps the repeat, moves it past
    // that day when it was next, and the lists and later times leave it out. Next year's date shows its year (#874).
    name: "skipping one time of a weekly repeat moves past it and keeps the repeat",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      // A weekly event 3 days out at 19:00 UTC (2 or 3 PM in New York, the same day there).
      const first = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate() + 3, 19));
      const day = first.toISOString().slice(0, 10);
      fake.sqlite
        .prepare("INSERT INTO events (id, userId, title, dateTime, repeat, input) VALUES ('game', 'student', 'Game night', ?, ?, 'Bandwidth')")
        .run(first.toISOString(), `weekly:${first.getUTCDay()}`);
      const reply = await textActions(fake, "no game night this week", [{ type: "updateEvent", eventId: "game", skip: day }]);
      const row = fake.sqlite.prepare("SELECT dateTime, repeat FROM events WHERE id = 'game'").get() as { dateTime: string; repeat: string };
      const weekLater = new Date(first.getTime() + 7 * 86_400_000).toISOString();
      const ok = row.dateTime === weekLater && row.repeat === `weekly:${first.getUTCDay()}|skip:${day}` && /^Skipped \w{3}, \w{3} \d+(?:, \d{4})?: Game night\. Next one: \w{3}, \w{3} \d+, (?:\d{4}, )?\d+:00 PM\.$/.test(reply);
      return ok ? undefined : JSON.stringify({ row, weekLater, reply });
    },
  },
  {
    // Reflect 2026-11-15: "1230" was dropped and its event saved all day. A number that's something else stays.
    name: "a time written without a colon is read as one; a course, room, count, address or second number isn't",
    async run() {
      const checks: [string, string][] = [
        ["meet Jordan 1230 tomorrow", "meet Jordan 12:30 tomorrow"],
        ["dinner 730 fri", "dinner 7:30 fri"],
        ["lunch 1230pm", "lunch 12:30pm"],
        ["gym 0630", "gym 6:30"],
        ["MAC 1105 exam fri", "MAC 1105 exam fri"],
        ["bio 1010 exam tmrw", "bio 1010 exam tmrw"],
        ["room 1230 meeting", "room 1230 meeting"],
        ["Nov 1230", "Nov 1230"],
        ["read 100 pages tmrw", "read 100 pages tmrw"],
        ["dentist 1230 Main St tuesday", "dentist 1230 Main St tuesday"],
        ["pay $100 fri", "pay $100 fri"],
        ["call 555 1234", "call 555 1234"],
        ["meet 1230 and 1245", "meet 1230 and 1245"],
        ["dentist 9am, then 1230", "dentist 9am, then 1230"],
        ["1275 thing", "1275 thing"],
        ["taxes 2026", "taxes 2026"],
      ];
      const wrong = checks.filter(([text, expected]) => colonTimes(text) !== expected).map(([text]) => `${text} -> ${colonTimes(text)}`);
      return wrong.length ? wrong.join("; ") : undefined;
    },
  },
  {
    // The interpreter's own fixes to a model's answer, with a scripted model (no AI): reflect 2026-11-12's titles and
    // deletes, and reflect 2026-11-15's past dates and bare times.
    name: "the interpreter fixes titles, never adds on a delete, leaves off passed dates and reads bare times",
    async run() {
      // Noon, whatever time the test runs: between midnight and 4 AM "tomorrow" means today (the late-night rule).
      const localNow = new Date(`${toLocal(NOW, "America/New_York").toISOString().slice(0, 10)}T12:00:00Z`);
      const today = localNow.toISOString().slice(0, 10);
      const plus = (days: number) => new Date(localNow.getTime() + days * 86_400_000).toISOString().slice(0, 10);
      const long = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
      const seen: string[] = [];
      const run = async (text: string, actions: unknown[]) => {
        const ai = { run: async (_model: string, input: { messages: { content: string }[] }) => (seen.push(input.messages[1].content), { response: { actions } }) } as unknown as Ai;
        return workersAiInterpreter(ai).interpret(text, { localNow, events: [] });
      };
      const fri = plus(3);
      const checks: [string, unknown[], (result: Awaited<ReturnType<typeof run>>) => boolean][] = [
        ["move nail appt to fri 3pm", [{ action: "createEvent", title: "Move Nail appt", date: fri, time: "15:00" }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].title === "Nail appt"],
        ["outfit for friday", [{ action: "createEvent", title: "Outfit for", date: fri }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].title === "Outfit"],
        ["Cancel game night fri", [{ action: "createEvent", title: "Cancel game night", date: fri }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].title === "Cancel game night"],
        ["cancel tuesday lara", [{ action: "createEvent", title: "Cancel tuesday lara", date: fri }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].title === "Cancel lara"],
        ["delete lara", [{ action: "createEvent", title: "Lara", date: fri }], (r) => JSON.stringify(r.actions) === JSON.stringify([{ type: "deleteEvent", eventId: null, title: "Lara", localDate: fri }])],
        ["remove the haircut on friday", [{ action: "createEvent", title: "Cancel haircut", date: fri }], (r) => JSON.stringify(r.actions) === JSON.stringify([{ type: "deleteEvent", eventId: null, title: "Haircut", localDate: fri }])],
        ["Delete my piano lesson", [{ action: "createEvent", title: "Piano lesson" }], (r) => JSON.stringify(r.actions) === JSON.stringify([{ type: "deleteEvent", eventId: null, title: "Piano lesson" }])],
        ["remove the haircut", [{ action: "deleteEvent", title: "Cancel haircut" }], (r) => JSON.stringify(r.actions) === JSON.stringify([{ type: "deleteEvent", eventId: null, title: "Haircut" }])],
        ["remove lara", [{ action: "deleteEvent", title: "Lara" }], (r) => JSON.stringify(r.actions) === JSON.stringify([{ type: "deleteEvent", eventId: null, title: "Lara" }])],
        // #602: "take off", voice-typed "takeoff by", never adds a second to-do.
        ["Takeoff by piano lesson", [{ action: "createEvent", title: "Piano lesson" }], (r) => JSON.stringify(r.actions) === JSON.stringify([{ type: "deleteEvent", eventId: null, title: "Piano lesson" }])],
        ["take off takeout menu", [{ action: "deleteEvent", title: "Takeoff takeout menu" }], (r) => JSON.stringify(r.actions) === JSON.stringify([{ type: "deleteEvent", eventId: null, title: "Takeout menu" }])],
        ["remind me to remove the stain", [{ action: "createEvent", title: "Remove the stain" }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].title === "Remove the stain"],
        ["delete lara and add gym", [{ action: "createEvent", title: "Gym" }], (r) => r.actions[0]?.type === "createEvent"],
        ["meet Robin 12:30 tmrw at Library", [{ action: "createEvent", title: "Meet Robin", date: plus(1), time: "12:30" }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].title === "Meet Robin at Library"],
        ["dentist 3pm fri at 120 Oak St", [{ action: "createEvent", title: "Dentist", date: fri, time: "15:00" }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].title === "Dentist at 120 Oak St"],
        ["lunch at noon fri", [{ action: "createEvent", title: "Lunch", date: fri, time: "12:00" }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].title === "Lunch"],
        ["look at the report fri", [{ action: "createEvent", title: "Look at the report", date: fri }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].title === "Look at the report"],
        [
          `Hair cut ${long(plus(-2))} at 1:30\n\nBook club ${long(plus(4))} at 7pm`,
          [{ action: "createEvent", title: "Hair cut", date: `${Number(today.slice(0, 4)) + 1}${plus(-2).slice(4)}`, time: "13:30" }, { action: "createEvent", title: "Book club", date: plus(4), time: "19:00" }],
          (r) => r.actions.length === 1 && r.actions[0].type === "createEvent" && r.actions[0].title === "Book club" && JSON.stringify(r.passed) === JSON.stringify([plus(-2)]),
        ],
        [`trip ${long(plus(-90))}`, [{ action: "createEvent", title: "Trip", date: `${Number(today.slice(0, 4)) + 1}${plus(-90).slice(4)}` }], (r) => r.actions.length === 1 && !r.passed],
        ["meet Jordan 1230 tomorrow", [{ action: "createEvent", title: "Meet Jordan", date: plus(1), when: "tomorrow", time: "12:30" }], (r) => r.actions[0]?.type === "createEvent" && r.actions[0].localDateTime === `${plus(1)}T12:30` && seen.at(-1) === "meet Jordan 12:30 tomorrow"],
      ];
      const wrong: string[] = [];
      for (const [text, actions, ok] of checks) {
        const result = await run(text, actions);
        if (!ok(result)) wrong.push(`${text} -> ${JSON.stringify(result)}`);
      }
      return wrong.length ? wrong.join("; ") : undefined;
    },
  },
  {
    // Park charts slice 1 (Mr. Levine, 2026-11-17): one source for each starter, and everyone counts, testers too.
    name: "the park files each new user under the last touch before they first became active, and counts testers",
    async run() {
      const now = new Date("2026-12-17T15:00:00Z");
      const fake = fakeD1();
      await text(fake, "RVSU"); // a new number's first text is the partner-school keyword
      const at = new Date(now.getTime() - 60_000).toISOString();
      fake.sqlite.prepare("UPDATE messages SET createdAt = ? WHERE userId = (SELECT id FROM users WHERE source = 'rvsu')").run(at);
      fake.sqlite.exec(`
        INSERT INTO users (id, invitedBy) VALUES ('friend', 'K7Q2');
        INSERT INTO users (id, importedAt) VALUES ('app', '2026-11-14T16:09:00Z');
        INSERT INTO users (id, source) VALUES ('scooped', 'app');
        INSERT INTO users (id, tipsHeld) VALUES ('winback', 1), ('back', 1);
        INSERT INTO users (id, createdAt) VALUES ('tester', '2026-10-20T12:00:00Z'), ('stopper', '2026-11-16T12:00:00Z');
        INSERT INTO messages (id, userId, direction, kind, channel, body, status, createdAt) VALUES ('inv', 'winback', 'out', 'invite', 'Test', 'x', 'sent', '2026-11-05T12:00:00Z');
      `);
      for (const id of ["friend", "app", "scooped", "winback", "back", "tester", "stopper"]) {
        fake.sqlite.prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, actions, createdAt) VALUES (?, ?, 'in', 'text', 'Test', 'hi', 'done', ?, ?)").run(`in-${id}`, id, id === "stopper" ? "stop" : "createEvent", at);
      }
      // New Users counts starters who are active by the War Room's measure (2026-11-18): the partner-school one adds something too.
      fake.sqlite.exec("INSERT INTO messages (id, userId, direction, kind, channel, body, status, actions, createdAt) SELECT 'in-rvsu2', userId, 'in', 'text', 'Test', 'x', 'done', 'createEvent', createdAt FROM messages WHERE direction = 'in' AND body = 'RVSU' AND userId != 'stray' LIMIT 1");
      // A confirmed partner-school student whose first activation came before the keyword (a stray text first) is still the school's.
      fake.sqlite.exec(`INSERT INTO users (id) VALUES ('stray');
        INSERT INTO messages (id, userId, direction, kind, channel, body, status, actions, createdAt) VALUES
          ('st1', 'stray', 'in', 'text', 'Test', '844) 625-5299', 'done', 'createEvent', '${at}'),
          ('st2', 'stray', 'in', 'text', 'Test', 'RVSU', 'done', 'connect:canvas', '${new Date(Date.parse(at) + 17_000).toISOString()}');
        INSERT INTO connections (userId, input, domain, accessToken) VALUES ('stray', 'canvas', 'rvsu.instructure.com', 'x');`);
      const { full } = await import("../../src/parkData.ts");
      const joined = (await full(fake.db, now)).days.at(-1)!.joined;
      const want = { friend: 1, partner: 2, winback: 1, app: 3, website: 0, other: 1 }; // the tester is other; a first STOP isn't a start
      return JSON.stringify(joined) === JSON.stringify(want) ? undefined : JSON.stringify(joined);
    },
  },
  {
    // Park charts slice 2 (2026-11-17): Stops counts leavers apart. Active right now (Mr. Levine, 2026-11-20): the war room
    // counts people whose latest sign of use came after any empty list or STOP, and the Mushroom Shed's pool is who's
    // reachable and isn't, in 5 layers by the milestone that says what would bring them back (2026-11-20).
    name: "the park counts a STOP after lists as a leaver, people active right now, and a pool of reachable people who aren't active",
    async run() {
      const fake = fakeD1();
      const now = new Date("2026-12-17T15:00:00Z");
      const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
      fake.sqlite.exec("INSERT INTO users (id, createdAt) VALUES ('leaver', '2026-01-01T00:00:00Z'), ('replier', '2026-01-01T00:00:00Z'), ('old', '2026-01-01T00:00:00Z')");
      fake.sqlite.prepare("INSERT INTO users (id, createdAt) VALUES ('fresh', ?)").run(ago(3)); // made 3 days ago, never active
      const add = fake.sqlite.prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, actions, createdAt) VALUES (?, ?, ?, ?, 'Test', 'x', ?, ?, ?)");
      add.run("d1", "leaver", "out", "digest", "sent", "items", ago(5)); // getting lists, then STOP
      add.run("s1", "leaver", "in", "text", "done", "stop", ago(0.001));
      add.run("i1", "replier", "out", "invite", "sent", null, ago(5)); // a STOP answering an invite
      add.run("s2", "replier", "in", "text", "done", "stop", ago(0.001));
      add.run("o1", "old", "in", "text", "done", null, ago(22)); // started 22 days ago, never set up, a list 13 days ago
      add.run("o2", "old", "out", "digest", "sent", null, ago(13));
      fake.sqlite.exec("UPDATE users SET optedOut = 1 WHERE id IN ('leaver', 'replier')"); // as STOP does
      // Legacy accounts that never texted: one signed up 5 years ago, a moved partner-school student cut off by the key rotation
      // on May 1, 2026, and one who went quiet in legacy just before it, at the end of the semester.
      fake.sqlite.exec(`INSERT INTO users (id, createdAt, signedUpAt, tipsHeld, inactiveSince) VALUES
        ('grad', '2026-11-14T00:00:00Z', '2021-07-01T12:00:00Z', 0, NULL),
        ('lost', '2026-11-02T00:00:00Z', '2024-08-20T12:00:00Z', 1, '2026-05-01T10:00:00Z'),
        ('term', '2026-11-02T00:00:00Z', '2024-08-20T12:00:00Z', 1, '2026-04-28T10:00:00Z')`);
      fake.sqlite.exec("INSERT INTO users (id, createdAt) VALUES ('reader', '2026-01-01T00:00:00Z'), ('cleared', '2026-01-01T00:00:00Z')");
      add.run("r1", "reader", "out", "digest", "sent", "items", ago(2)); // getting lists: active
      add.run("c1", "cleared", "out", "digest", "sent", "items", ago(6)); // a list, then "All clear" yesterday: in the pool since
      add.run("c2", "cleared", "out", "digest", "sent", "empty", ago(1));
      // Getting lists until their phone refused 3 in a row: can't reach, its own layer (Mr. Levine, 2026-11-22).
      fake.sqlite.exec("INSERT INTO users (id, createdAt) VALUES ('blocked', '2026-01-01T00:00:00Z')");
      fake.sqlite.prepare("INSERT INTO contacts (userId, output, address, stoppedAt) VALUES ('blocked', 'Test', '+15550000009', ?)").run(ago(1));
      add.run("b1", "blocked", "out", "digest", "sent", "items", ago(4));
      const { full } = await import("../../src/parkData.ts");
      const data = await full(fake.db, now);
      const today = data.days.at(-1)!;
      const wrong: string[] = [];
      if (today.stops !== 2 || today.leavers !== 1) wrong.push(`stops ${today.stops}, leavers ${today.leavers}`);
      if (data.war.all.at(-1)!.n !== 2) wrong.push(`today's peak ${data.war.all.at(-1)!.n}, not 2 (the reader, and the leaver until their STOP today)`);
      // 'old' texted and never got set up; 'cleared' was active, then got "All clear"; 'fresh' (made 3 days ago, never
      // texted) and 'term' (quiet in legacy before the rotation) are probably students; 'lost', the breach; 'grad', 5 years.
      const { total, layers } = data.pool.all;
      if (total !== 7) wrong.push(`pool ${total}, not 7`);
      // Campaign layers smallest first (ties as stored), then years quiet in order: 'fresh' and 'term' under a year, 'grad'
      // 5 years since its 2021 sign-up (Mr. Levine, 2026-11-22).
      const grad = `y${Math.floor((now.getTime() - Date.parse("2021-07-01T12:00:00Z")) / (365.25 * 86_400_000))}`;
      const want = [{ key: "breach", n: 1 }, { key: "quiet", n: 1 }, { key: "started", n: 1 }, { key: "unreachable", n: 1 }, { key: "y0", n: 2 }, { key: grad, n: 1 }];
      if (JSON.stringify(layers) !== JSON.stringify(want)) wrong.push(`layers ${JSON.stringify(layers)}`);
      return wrong.length ? wrong.join("; ") : undefined;
    },
  },
  {
    // Walkers are only active users (Mr. Levine, 2026-11-20): of the people who texted in within the last 6 hours, only
    // those active right now walk the park.
    name: "the park's walkers are only active users who texted in within the last 6 hours",
    async run() {
      const fake = fakeD1();
      const now = new Date();
      const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
      fake.sqlite.exec("INSERT INTO users (id) VALUES ('adder'), ('hi'), ('reader'), ('stopper'), ('earlier')");
      const add = fake.sqlite.prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, actions, createdAt) VALUES (?, ?, ?, ?, 'Test', 'x', ?, ?, ?)");
      add.run("a1", "adder", "in", "text", "done", "createEvent", ago(1)); // added something: active
      add.run("h1", "hi", "in", "text", "done", null, ago(1)); // a lone "hi": not active
      add.run("r0", "reader", "out", "digest", "sent", "items", ago(30)); // getting lists, texted a question: active
      add.run("r1", "reader", "in", "text", "done", null, ago(2));
      add.run("s0", "stopper", "in", "text", "done", "createEvent", ago(3)); // active, then STOP
      add.run("s1", "stopper", "in", "text", "done", "stop", ago(2));
      add.run("e1", "earlier", "in", "text", "done", "createEvent", ago(7)); // active, but texted 7 hours ago
      const { activeWalkers, news } = await import("../../src/parkData.ts");
      const marks = new Set(await activeWalkers(fake.db, now));
      const hour = await news(fake.db, now, null, 6);
      const whoOf = (id: string) => hour.events.find((e) => e.id === id)?.who;
      const want = [whoOf("a1"), whoOf("r1")];
      if (marks.size !== 2 || !want.every((m) => m && marks.has(m))) return `walkers ${[...marks].join(", ")}, not the adder and the reader`;
      if (JSON.stringify(hour.active?.slice().sort()) !== JSON.stringify([...marks].sort())) return "the page's walkers differ";
      return undefined;
    },
  },
  {
    name: "a feature request is saved as feedback with its own reply and action mark; a plain feedback still gets thanks",
    async run() {
      const fake = fakeD1();
      await connected(fake, new Date(NOW.getTime() + HOUR));
      const feature = "Sorry, I'm not advanced enough to do that yet. It's been filed as something we'll try to do in a future update.";
      const ask = "make me a study plan for finals";
      const asked = await textActions(fake, ask, [{ type: "createFeedback", body: ask, feature: true }]);
      const plain = await textActions(fake, "this app is awesome, add dark mode", [{ type: "createFeedback", body: "this app is awesome, add dark mode" }]);
      const both = await textActions(fake, "buy stamps, split my assignments 3 a day", [
        { type: "createEvent", title: "Buy stamps" },
        { type: "createFeedback", body: "split my assignments 3 a day", feature: true },
      ]);
      const rows = (fake.sqlite.prepare("SELECT body FROM feedback ORDER BY rowid").all() as { body: string }[]).map((row) => row.body);
      const actions = (fake.sqlite.prepare("SELECT actions FROM messages WHERE direction = 'in' AND kind = 'text' ORDER BY rowid").all() as { actions: string }[]).map((row) => row.actions);
      const ok =
        asked === feature &&
        plain === "Thanks for the feedback!" &&
        both === `Added: To do: Buy stamps\n${feature}` &&
        JSON.stringify(rows) === JSON.stringify([ask, "this app is awesome, add dark mode", "split my assignments 3 a day"]) &&
        JSON.stringify(actions) === JSON.stringify(["createFeedback:feature", "createFeedback", "createEvent,createFeedback:feature"]);
      return ok ? undefined : JSON.stringify({ asked, plain, both, rows, actions });
    },
  },
];

let failed = 0;
for (const testCase of cases) {
  const problem = await testCase.run();
  if (problem) failed++;
  console.log(`${problem ? "FAIL" : "pass"}  ${testCase.name}${problem ? `: ${problem}` : ""}`);
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
