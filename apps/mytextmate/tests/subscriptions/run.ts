// Checks who pays, and what Stripe hears and says (#1338). A fake D1 and a made-up Stripe: nothing here can charge anyone.
//   npm run test:subscriptions

import { createHmac } from "node:crypto";
import { appApi } from "../../src/appApi.ts";
import type { Action } from "../../src/core/actions.ts";
import type { Connect } from "../../src/core/connect.ts";
import { sendQueuedDigest } from "../../src/core/digest.ts";
import { handleIncoming } from "../../src/core/handleIncoming.ts";
import type { Interpreter } from "../../src/core/interpreter.ts";
import { sendDueReminders } from "../../src/core/reminders.ts";
import { queueCanvasNudges } from "../../src/integrations/canvas/nudge.ts";
import { signInApi } from "../../src/signIn.ts";
import * as store from "../../src/core/store.ts";
import { cancelStopped, type Selling, sellingFrom, stripeWebhook, unpaidFrom } from "../../src/subscriptions.ts";
import { fakeD1 } from "../digest/fakeD1.ts";

const NOW = Date.parse("2027-02-10T18:00:00Z");
const DAY = 86_400_000;
const SECRET = "made-up-secret";
const SELLING: Selling = { start: "2027-02-01", key: "made-up-key", webhookSecret: SECRET, monthly: "price_m", yearly: "price_y" };
const PAYER = { name: "Test State", keyword: "tsu", domain: "test.instructure.com" };
const FREE = { status: "free", paidBy: null };

type Asked = { method: string; path: string; body: Record<string, string>; once: string | null };

// Early joined before subscriptions, new after, and paid goes to the school that pays.
async function setUp(selling: Selling | null = SELLING) {
  const { db, sqlite } = fakeD1();
  sqlite.exec(`
    INSERT INTO users (id, createdAt) VALUES ('early', '2026-12-01T12:00:00.000Z'), ('new', '2027-02-05T02:00:00.000Z'), ('paid', '2027-02-05T12:00:00.000Z');
    INSERT INTO contacts (userId, output, address) VALUES ('early', 'Bandwidth', '+15555550123'), ('new', 'Bandwidth', '+15555550199'), ('paid', 'Bandwidth', '+15555550188');
    INSERT INTO connections (userId, input, domain, accessToken) VALUES ('paid', 'canvas', 'test.instructure.com', 'secret');`);
  for (const id of ["early", "new", "paid"]) await store.addSession(db, id.padEnd(22, "x"), id, new Date(NOW));
  await store.createLink(db, "l".repeat(22), { userId: "new", purpose: "settings", expiresAt: new Date(NOW + 60 * DAY) });
  const at = { ms: 0 };
  const asked: Asked[] = [];
  const there: Record<string, object> = {}; // Stripe's subscriptions
  const down = { now: false };
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const path = url.replace("https://api.stripe.com/v1/", "");
    asked.push({ method: init.method!, path, body: Object.fromEntries(new URLSearchParams(String(init.body ?? ""))), once: new Headers(init.headers).get("Idempotency-Key") });
    if (down.now) return Response.json({ error: { type: "api_error" } }, { status: 500 });
    const id = path.split("/")[1];
    if (path.startsWith("subscriptions/")) return there[id] ? Response.json(there[id]) : Response.json({ error: { code: "resource_missing" } }, { status: 404 });
    return Response.json({ url: `https://stripe.example/${path}` });
  }) as typeof fetch;
  const ask = async (who: string, method: string, path: string, body?: object) => {
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${who.length === 22 ? who : who.padEnd(22, "x")}` };
    const request = new Request(`https://app.mytextmate.com/api/${path}`, { method, headers, ...(body && { body: JSON.stringify(body) }) });
    const response = (await appApi(request, { db, now: new Date(NOW + at.ms), pull: async () => {}, connectionsKey: "", selling, payers: [PAYER], allow: async () => true }))!;
    return { code: response.status, ...((await response.json()) as Record<string, any>) } as Record<string, any>;
  };
  const status = async (who: string) => (await ask(who, "GET", "account")).person.subscription;
  // Stripe saying a subscription changed, after it did.
  const tell = async (id: string, userId: string | null, state: string, more: { paused?: boolean; type?: string; secret?: string; ago?: number; customer?: string } = {}) => {
    there[id] = { id, customer: more.customer ?? "cus_1", status: state, pause_collection: more.paused ? {} : null, metadata: userId ? { mytextmateUser: userId } : { userId: "old" } };
    const type = more.type ?? "customer.subscription.updated";
    const body = JSON.stringify({ type, data: { object: type.startsWith("checkout") ? { id: "cs_1", subscription: id } : { id } } });
    const t = Math.floor((NOW + at.ms) / 1000) - (more.ago ?? 0);
    const signature = `t=${t},v1=${"0".repeat(64)},v1=${createHmac("sha256", more.secret ?? SECRET).update(`${t}.${body}`).digest("hex")}`;
    const request = new Request("https://app.mytextmate.com/webhooks/stripe", { method: "POST", headers: { "Stripe-Signature": signature }, body });
    return (await stripeWebhook(request, db, selling, new Date(NOW + at.ms)))!.status;
  };
  const count = (sql: string) => Number(Object.values(sqlite.prepare(sql).get()!)[0]);
  return { db, sqlite, at, asked, down, ask, status, tell, count };
}

// The same people, texting on the real clock, with the AI always hearing a to-do, "dentist".
async function texting() {
  const t = await setUp();
  const unpaid = unpaidFrom(t.db, { ...SELLING, start: "2026-12-02" }, [PAYER])!; // after early joined, before today
  const sent: string[] = [];
  const links: string[] = [];
  const output = { name: "Bandwidth", send: async (_to: string, body: string) => (sent.push(body), { id: `t${sent.length}` }) };
  const plain = (body: string) => body.replace(/https:\/\/app\.mytextmate\.com\/start\/[\w-]{22}(\?step=\d)?/, (_all, step = "") => (links.push(step), "LINK"));
  const dentist: Action[] = [{ type: "createEvent", title: "Dentist", localDateTime: null }];
  const canvas: Connect = { word: "canvas", label: "Canvas", url: (token) => `https://c.example/${token}`, places: { [PAYER.keyword]: PAYER.domain } };
  const text = async (from: string, body: string, actions = dentist) => {
    const before = sent.length;
    const interpreter: Interpreter = { interpret: async () => ({ actions }) };
    await handleIncoming({ input: "Bandwidth", from, body, messageId: `m${crypto.randomUUID()}` }, { db: t.db, interpreter, output, connects: [canvas], unpaid });
    return sent.slice(before).map(plain);
  };
  return { ...t, unpaid, sent, links, output, plain, text };
}

const cases: { name: string; run: () => Promise<unknown[][]> }[] = [
  {
    name: "while it's off, everyone is free, nobody can pay, and Stripe is never asked",
    run: async () => {
      const t = await setUp(null);
      return [
        [[await t.status("early"), await t.status("new"), await t.status("paid")], [FREE, FREE, FREE]],
        [(await t.ask("new", "POST", "subscription", { plan: "monthly" })).problem, "There's nothing for you to pay."],
        [[await t.tell("sub_1", "new", "active"), t.asked.length, t.count("SELECT COUNT(*) FROM subscriptions")], [404, 0, 0]],
      ];
    },
  },
  {
    name: "only a whole setting turns it on",
    run: async () => {
      const error = console.error;
      console.error = () => {};
      const all = [undefined, "", "{", "null", JSON.stringify({ ...SELLING, key: "" }), JSON.stringify({ ...SELLING, start: "soon" }), JSON.stringify({ ...SELLING, yearly: undefined })].map(sellingFrom);
      console.error = error;
      return [
        [all, all.map(() => null)],
        [sellingFrom(JSON.stringify(SELLING)), SELLING],
      ];
    },
  },
  {
    name: "who was here first and whose school pays are free, and someone new pays from the first day",
    run: async () => {
      const t = await setUp();
      const refused = [(await t.ask("early", "POST", "subscription", { plan: "monthly" })).code, (await t.ask("paid", "POST", "subscription", { plan: "monthly" })).code];
      return [
        [refused, [409, 409]],
        [t.asked.length, 0],
        [[await t.status("early"), await t.status("new"), await t.status("paid")], [FREE, { status: "none", paidBy: null }, { status: "active", paidBy: "Test State" }]],
      ];
    },
  },
  {
    name: "asking twice in a day opens one page, with no free days",
    run: async () => {
      const t = await setUp();
      const { url } = await t.ask("new", "POST", "subscription", { plan: "yearly" });
      await t.ask("l".repeat(22), "POST", "subscription", { plan: "yearly" }); // a texted link can pay too
      await t.ask("new", "POST", "subscription", { plan: "monthly" });
      const [first, second, third] = t.asked;
      t.at.ms = DAY;
      await t.ask("new", "POST", "subscription", { plan: "yearly" });
      const bad = (await t.ask("new", "POST", "subscription", { plan: "weekly" })).code;
      return [
        [url, "https://stripe.example/checkout/sessions"],
        [[first.body["line_items[0][price]"], first.body["subscription_data[metadata][mytextmateUser]"], first.body.mode], ["price_y", "new", "subscription"]],
        [Object.keys(first.body).filter((key) => key.includes("trial")), []],
        [[first.once === second.once, first.once === third.once, first.once === t.asked[3].once], [true, false, false]],
        [[third.body["line_items[0][price]"], bad], ["price_m", 400]],
      ];
    },
  },
  {
    name: "Stripe's news changes who pays, and only Stripe's",
    run: async () => {
      const t = await setUp();
      const answers = [await t.tell("sub_1", "new", "active", { secret: "wrong" }), await t.tell("sub_1", "new", "active", { ago: 301 })];
      const before = (await t.status("new")).status;
      const seen: string[] = [];
      for (const [state, more] of [["trialing", { type: "checkout.session.completed" }], ["active", {}], ["active", { paused: true }], ["past_due", {}], ["active", {}], ["canceled", {}]] as const) {
        answers.push(await t.tell("sub_1", "new", state, more));
        seen.push((await t.status("new")).status);
      }
      const other = [await t.tell("sub_9", null, "active"), await t.tell("sub_1", "new", "incomplete")];
      return [
        [answers, [401, 401, 200, 200, 200, 200, 200, 200]],
        [before, "none"],
        [seen, ["active", "active", "paused", "pastDue", "active", "none"]],
        [[other, t.count("SELECT COUNT(*) FROM subscriptions")], [[200, 200], 1]],
        [t.asked.some(({ method }) => method === "DELETE"), false],
        [t.count("SELECT SUM(people) FROM setupCounts WHERE step = 8"), 1], // the first payment, once
      ];
    },
  },
  {
    name: "someone who pays can manage it, but a texted link can't open their receipts",
    run: async () => {
      const t = await setUp();
      const nothing = (await t.ask("new", "POST", "manage", {})).code;
      await t.tell("sub_1", "new", "active", { customer: "cus_7" });
      const { url } = await t.ask("new", "POST", "manage", {});
      const again = (await t.ask("new", "POST", "subscription", { plan: "monthly" })).code;
      const link = (await t.ask("l".repeat(22), "POST", "manage", {})).code;
      return [
        [[nothing, again, link], [409, 409, 403]],
        [[url, t.asked.at(-1)!.body.customer], ["https://stripe.example/billing_portal/sessions", "cus_7"]],
      ];
    },
  },
  {
    name: "deleting an account cancels first, and nothing is deleted when Stripe doesn't answer",
    run: async () => {
      const t = await setUp();
      await t.tell("sub_1", "new", "active");
      const error = console.error;
      console.error = () => {};
      t.down.now = true;
      const refused = (await t.ask("new", "DELETE", "account")).code;
      const still = t.count("SELECT COUNT(*) FROM users WHERE id = 'new'");
      t.down.now = false;
      const gone = (await t.ask("new", "DELETE", "account")).code;
      const { method, path } = t.asked.at(-1)!;
      // Stripe's page was still open, and they paid after deleting.
      const late = await t.tell("sub_2", "new", "active");
      console.error = error;
      return [
        [[refused, still, gone], [502, 1, 200]],
        [[method, path], ["DELETE", "subscriptions/sub_1"]],
        [[late, t.asked.at(-1)!.method, t.asked.at(-1)!.path], [200, "DELETE", "subscriptions/sub_2"]],
        [t.count("SELECT COUNT(*) FROM subscriptions"), 0],
      ];
    },
  },
  {
    name: "STOP cancels, again a minute later when Stripe doesn't answer, and nobody else's",
    run: async () => {
      const t = await setUp();
      await t.tell("sub_1", "new", "active");
      await t.tell("sub_2", "early", "active", { customer: "cus_2" });
      const sweep = async () => {
        const before = t.asked.length;
        await cancelStopped(t.db, SELLING, new Date(NOW));
        return t.asked.slice(before).map(({ method, path }) => `${method} ${path}`);
      };
      const nobody = await sweep();
      await store.setOptedOut(t.db, "new", true);
      await cancelStopped(t.db, null, new Date(NOW));
      const error = console.error;
      console.error = () => {};
      t.down.now = true;
      const down = await sweep();
      const still = t.count("SELECT COUNT(*) FROM subscriptions WHERE status = 'active'");
      t.down.now = false;
      console.error = error;
      const up = await sweep();
      return [
        [[nobody, down, still, up, await sweep()], [[], ["DELETE subscriptions/sub_1"], 2, ["DELETE subscriptions/sub_1"], []]],
        [(await t.ask("new", "POST", "subscription", { plan: "monthly" })).code, 403],
        [(await t.status("early")).status, "active"],
      ];
    },
  },
  {
    name: "someone new who texts gets the approved words with a link to setup, and what they add is saved",
    run: async () => {
      const t = await texting();
      const welcome = "Welcome to MyTextMate! One text a day with what's coming up, so nothing slips your mind. See your own list in about a minute: LINK\n\n$2 a month, or free if your school pays. Msg & data rates may apply. Reply HELP for help, STOP to opt out.";
      const start = await t.text("+15555550001", "START");
      const add = await t.text("+15555550001", "dentist");
      const again = await t.text("+15555550001", "START");
      const first = await t.text("+15555550002", "dentist");
      const canvas = await t.text("+15555550003", "canvas");
      const school = await t.text("+15555550004", "tsu");
      const schoolAdd = await t.text("+15555550004", "dentist");
      const early = await t.text("+15555550123", "dentist");
      const steps = t.links;
      return [
        [[start, again, canvas], [[welcome], [welcome], [welcome]]],
        [add, ["Added: To do: Dentist. Subscribe to get your daily list and reminders: LINK"]],
        [first, [welcome, "Added: To do: Dentist"]],
        [[school[0].startsWith("Welcome to MyTextMate! I will automatically text you your assignments"), schoolAdd, early], [true, ["Added: To do: Dentist"], ["Added: To do: Dentist"]]],
        [steps, ["", "?step=7", "", "", ""]],
      ];
    },
  },
  {
    name: "a list, a reminder, MORE and RESUME all say to subscribe until they pay, and none says a text is coming",
    run: async () => {
      const t = await texting();
      const [mine, early, note] = ["+15555550199", "+15555550123", "Subscribe to get your daily list and reminders: LINK"];
      const dayAfter = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
      const remind: Action[] = [{ type: "createEvent", title: "Dentist", localDateTime: `${dayAfter}T15:00`, remind: "early" }];
      const habit: Action[] = [{ type: "createEvent", title: "Meds", localDateTime: `${dayAfter}T18:30`, repeat: "daily" }];
      const read: Action[] = [{ type: "readEvents" }];
      const added = [...(await t.text(mine, "remind me dentist", remind)), ...(await t.text(mine, "meds daily", habit))];
      const id = String(t.sqlite.prepare("SELECT id FROM events WHERE title = 'Dentist'").get()!.id);
      const again = await t.text(mine, "remind me about dentist", [{ type: "updateEvent", eventId: id, remind: "early" }]);
      const kept = t.count("SELECT COUNT(*) FROM events WHERE userId = 'new' AND remindAt IS NOT NULL");
      const asked = [await t.text(mine, "what's coming up", read), await t.text(mine, "MORE"), await t.text(mine, "RESUME")];
      const gone = await t.text(mine, "delete dentist", [{ type: "deleteEvent", eventId: id }]);
      const first = await t.text("+15555550005", "what's coming up", read);
      const free = [...(await t.text(early, "remind me dentist", remind)), ...(await t.text(early, "what's coming up", read))];
      return [
        [[...added, ...again].map((reply) => reply.endsWith(`. ${note}`) && !/I'll text you|remind me/.test(reply)), [true, true, true]],
        [kept, 2],
        [asked, [[note], [note], [`Resumed. ${note}`]]],
        [[gone.length, gone[0].startsWith("Deleted: "), gone[0].includes("Subscribe")], [1, true, false]],
        [[first.length, first[0].startsWith("Welcome to MyTextMate! One text a day")], [1, true]],
        [[free[0].includes("I'll text you"), free[1].includes("Dentist"), free.join().includes("Subscribe")], [true, true, false]],
      ];
    },
  },
  {
    name: "no reminders until they pay, one missed never comes late, and a habit goes on to its next day",
    run: async () => {
      const t = await texting();
      const at = "2027-02-10T18:00:00.000Z";
      t.sqlite.exec(`INSERT INTO events (id, userId, title, dateTime, remindAt, repeat, input) SELECT 'o' || id, id, 'Dentist', '2027-02-10T19:00:00.000Z', '${at}', NULL, 'x' FROM users;
        INSERT INTO events (id, userId, title, dateTime, remindAt, repeat, input) SELECT 'h' || id, id, 'Meds', '${at}', '${at}', 'daily', 'x' FROM users`);
      const run = async (ms: number) => {
        const before = t.sent.length;
        await sendDueReminders({ db: t.db, outputs: { Bandwidth: t.output }, now: new Date(NOW + ms), unpaid: t.unpaid });
        return t.sent.length - before;
      };
      const unpaid = await run(0);
      const next = String(t.sqlite.prepare("SELECT remindAt FROM events WHERE id = 'hnew'").get()!.remindAt);
      await t.tell("sub_1", "new", "active");
      return [
        [[unpaid, next], [2, "2027-02-11T18:00:00.000Z"]],
        [await run(5 * 60_000), 0],
        [await run(DAY), 3],
      ];
    },
  },
  {
    name: "someone who left Canvas's login gets no follow-up while setting up or until they pay",
    run: async () => {
      const t = await texting();
      const noon = new Date("2027-02-10T17:00:00Z");
      t.sqlite.exec("INSERT INTO users (id, createdAt, source) VALUES ('guest', '2027-02-10T12:00:00.000Z', 'guest')");
      for (const userId of ["early", "new", "guest"]) {
        const token = userId.padEnd(22, "c");
        await store.createLink(t.db, token, { userId, purpose: "canvas", expiresAt: new Date(NOW + DAY) });
        await store.setLinkDomain(t.db, token, "other.instructure.com", null);
      }
      t.sqlite.exec("UPDATE links SET createdAt = '2027-02-10T15:00:00.000Z'");
      await queueCanvasNudges(t.db, noon, t.unpaid);
      return [[t.sqlite.prepare("SELECT userId FROM messages WHERE kind = 'nudge'").all().map(({ userId }) => userId), ["early"]]];
    },
  },
  {
    name: "no daily list until they pay, then the next one comes on time",
    run: async () => {
      const t = await texting();
      const due = "2027-02-10T13:00:00.000Z";
      t.sqlite.exec(`UPDATE users SET nextSendAt = '${due}'; INSERT INTO events (id, userId, title, dateTime, input) SELECT 'e' || id, id, 'Dentist', '2027-02-11T20:00:00Z', 'x' FROM users`);
      const list = async (userId: string, dueAt = due) => {
        const before = t.sent.length;
        await sendQueuedDigest({ db: t.db, outputs: { Bandwidth: t.output }, digest: { userId, dueAt }, now: new Date(NOW), unpaid: t.unpaid });
        return [t.sent.length - before, (await store.findUser(t.db, userId))!.nextSendAt];
      };
      const [mine, others] = [await list("new"), [await list("early"), await list("paid")]];
      await t.tell("sub_1", "new", "active");
      return [
        [mine, [0, "2027-02-11T13:00:00.000Z"]],
        [others.map(([sent]) => sent), [1, 1]],
        [(await list("new", "2027-02-11T13:00:00.000Z"))[0], 1],
      ];
    },
  },
  {
    name: "someone new who signs in to the app gets the setup link, and one who has set up gets a short welcome",
    run: async () => {
      const t = await texting();
      const joined = async (phone: string, guest: boolean) => {
        const call = async (path: string, body: object, token?: string) => {
          const headers = { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) };
          return (await (await signInApi(new Request(`https://app.mytextmate.com/api/${path}`, { method: "POST", headers, body: JSON.stringify(body) }), { db: t.db, output: t.output, now: new Date(NOW), allow: async () => true, unpaid: t.unpaid }))!.json()) as { token?: string };
        };
        const token = guest ? (await call("guest", {})).token : undefined;
        await call("code", { phone });
        await call(guest ? "phone" : "session", { phone, code: t.sent.at(-1)!.match(/\d{6}/)![0] }, token);
        return t.plain(String(t.sqlite.prepare("SELECT body FROM messages WHERE kind = 'welcome' ORDER BY rowid DESC").get()!.body));
      };
      return [
        [(await joined("5555550166", false)).startsWith("Welcome to MyTextMate! One text a day with what's coming up"), true],
        [await joined("5555550167", true), 'Welcome to MyTextMate! Your list is saved. Text me anything else you don\'t want to forget, like "dentist tues 3pm". Msg & data rates may apply. Reply HELP for help, STOP to opt out.'],
      ];
    },
  },
  {
    name: "a second subscription for the same person is canceled, and an old one's news can't end the new one",
    run: async () => {
      const t = await setUp();
      const error = console.error;
      console.error = () => {};
      await t.tell("sub_1", "new", "active");
      await t.tell("sub_2", "new", "active");
      console.error = error;
      const second = t.asked.at(-1)!;
      await t.tell("sub_1", "new", "canceled");
      await t.tell("sub_3", "new", "active");
      await t.tell("sub_1", "new", "canceled");
      return [
        [[second.method, second.path], ["DELETE", "subscriptions/sub_2"]],
        [(await t.status("new")).status, "active"],
      ];
    },
  },
  {
    name: "a quiet account that still pays isn't deleted",
    run: async () => {
      const t = await setUp();
      await t.tell("sub_1", "new", "active");
      await store.deleteInactiveUsers(t.db, new Date(NOW + 900 * DAY));
      return [[[t.count("SELECT COUNT(*) FROM users WHERE id = 'new'"), t.count("SELECT COUNT(*) FROM users")], [1, 1]]];
    },
  },
];

let failed = 0;
for (const { name, run } of cases) {
  const wrong = (await run()).filter(([got, want]) => JSON.stringify(got) !== JSON.stringify(want));
  if (wrong.length) failed++;
  console.log(`${wrong.length ? "FAIL" : "pass"}  ${name}`);
  for (const [got, want] of wrong) console.log(`      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
