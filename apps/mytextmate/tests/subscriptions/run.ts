// Checks who pays, and what Stripe hears and says (#1338). A fake D1 and a made-up Stripe: nothing here can charge anyone.
//   npm run test:subscriptions

import { createHmac } from "node:crypto";
import { appApi } from "../../src/appApi.ts";
import * as store from "../../src/core/store.ts";
import { cancelStopped, type Selling, sellingFrom, stripeWebhook } from "../../src/subscriptions.ts";
import { fakeD1 } from "../digest/fakeD1.ts";

const NOW = Date.parse("2027-02-10T18:00:00Z");
const DAY = 86_400_000;
const SECRET = "made-up-secret";
const SELLING: Selling = { start: "2027-02-01", key: "made-up-key", webhookSecret: SECRET, monthly: "price_m", yearly: "price_y" };
const PAYER = { name: "Test State", domain: "test.instructure.com" };
const FREE = { status: "free", paidBy: null, trialEnds: null };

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
    const response = (await appApi(request, { db, now: new Date(NOW + at.ms), pull: async () => {}, connectionsKey: "", selling, payer: PAYER, allow: async () => true }))!;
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
  return { db, at, asked, down, ask, status, tell, count };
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
    name: "who was here first and whose school pays are free, and someone new has 30 days",
    run: async () => {
      const t = await setUp();
      const early = await t.status("early");
      const first = await t.status("new"); // joined Feb 4, 9 PM in New York
      const refused = [(await t.ask("early", "POST", "subscription", { plan: "monthly" })).code, (await t.ask("paid", "POST", "subscription", { plan: "monthly" })).code];
      t.at.ms = 40 * DAY;
      return [
        [early, FREE],
        [first, { status: "trial", paidBy: null, trialEnds: "2027-03-06" }],
        [refused, [409, 409]],
        [t.asked.length, 0],
        [[await t.status("early"), await t.status("new"), await t.status("paid")], [FREE, { status: "ended", paidBy: null, trialEnds: null }, { status: "active", paidBy: "Test State", trialEnds: null }]],
      ];
    },
  },
  {
    name: "subscribing early keeps the free days, and asking twice opens one page",
    run: async () => {
      const t = await setUp();
      const { url } = await t.ask("new", "POST", "subscription", { plan: "yearly" });
      await t.ask("l".repeat(22), "POST", "subscription", { plan: "yearly" }); // a texted link can pay too
      const [first, second] = t.asked;
      t.at.ms = 40 * DAY;
      await t.ask("new", "POST", "subscription", { plan: "monthly" });
      const bad = (await t.ask("new", "POST", "subscription", { plan: "weekly" })).code;
      return [
        [url, "https://stripe.example/checkout/sessions"],
        [[first.body["line_items[0][price]"], first.body["subscription_data[metadata][mytextmateUser]"], first.body.mode], ["price_y", "new", "subscription"]],
        [first.body["subscription_data[trial_end]"], String(Date.parse("2027-03-07T02:00:00Z") / 1000)],
        [first.once, second.once],
        [[t.asked[2].body["line_items[0][price]"], "subscription_data[trial_end]" in t.asked[2].body, t.asked[2].once === first.once], ["price_m", false, false]],
        [bad, 400],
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
        [before, "trial"],
        [seen, ["active", "active", "paused", "pastDue", "active", "trial"]], // canceled with free days left
        [[other, t.count("SELECT COUNT(*) FROM subscriptions")], [[200, 200], 1]],
        [t.asked.some(({ method }) => method === "DELETE"), false],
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
