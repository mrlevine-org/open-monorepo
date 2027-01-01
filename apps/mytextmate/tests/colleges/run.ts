// Checks a college signing itself up (ADR 0007): its price, each step, and what ends a signature. A fake D1, and no
// network.
//   npm run test:colleges

import { readFileSync } from "node:fs";
import { collegesApi, priceOf } from "../../src/colleges.ts";
import { canvasKey, type KeyStatus } from "../../src/integrations/canvas/key.ts";
import { fakeD1 } from "../digest/fakeD1.ts";

const COLLEGE = { college: "Sample State University", domain: "sample.instructure.com", students: 5000, term: "semester" };

function setUp() {
  const { db, sqlite } = fakeD1();
  const emails: { to: unknown; subject: string; text: string }[] = [];
  const at = { ms: 0, allow: true, key: "off" as KeyStatus, asked: 0 };
  const ask = async (method: string, path: string, body?: unknown, token?: string) => {
    const request = new Request(`https://www.mytextmate.com${path}`, { method, headers: { ...(token && { Authorization: `Bearer ${token}` }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const response = await collegesApi(request, {
      db,
      email: { send: async (message: never) => (emails.push(message), { messageId: "1" }) } as never,
      now: new Date(Date.parse("2027-01-04T15:00:00Z") + at.ms),
      allow: async () => at.allow,
      keyOf: async () => (at.asked++, at.key),
      later: () => {},
    });
    return response && { status: response.status, ...((await response.json()) as { token: string; which?: string; key?: string; quote: Record<string, never> & { [key: string]: unknown } }) };
  };
  const begin = async (more = {}) => (await ask("POST", "/api/quote", { ...COLLEGE, ...more }))!;
  const count = (sql: string) => Number(Object.values(sqlite.prepare(sql).get()!)[0]);
  return { ask, at, begin, count, db, emails, sqlite };
}

const cases: { name: string; run: () => Promise<unknown[][]> }[] = [
  {
    name: "a price rounds up to the next $1,000, a semester is half, and the page shows the same one",
    run: async () => {
      const line = readFileSync("public/site/js/colleges.js", "utf8").match(/const priceOf = (.+);/)![1];
      const page = new Function(`return ${line}`)() as typeof priceOf;
      const counts = [1, 499, 500, 501, 5000, 16167, 20000, 69233, 500_000];
      const all = (price: typeof priceOf) => counts.map((n) => [price(n, "year"), price(n, "semester")]);
      return [
        ["rounds up", priceOf(501, "year"), 17000],
        ["stays on an even thousand", priceOf(500, "year"), 16000],
        ["semester", priceOf(501, "semester"), 8500],
        ["the page agrees", all(page), all(priceOf)],
      ];
    },
  },
  {
    name: "a quote is saved, its link opens it, and Mr. Levine hears once",
    run: async () => {
      const t = setUp();
      const made = await t.begin();
      const opened = (await t.ask("GET", "/api/quote", undefined, made.token))!;
      return [
        ["made", made.status, 201],
        ["number", opened.quote.number, "MTM-1001"],
        ["prices", opened.quote.prices, { semester: 12500, year: 25000 }],
        ["price", opened.quote.price, 12500],
        ["emails", t.emails.map((e) => e.subject), ["Sample State University opened a quote"]],
        ["email's link", t.emails[0].text.includes(`/colleges#${made.token}`), true],
        ["the token isn't kept", t.count(`SELECT COUNT(*) FROM quotes WHERE tokenHash = '${made.token}'`), 0],
      ];
    },
  },
  {
    name: "a wrong link, a wrong count and too many asks are refused",
    run: async () => {
      const t = setUp();
      const wrong = (await t.ask("GET", "/api/quote", undefined, "A".repeat(22)))!;
      const none = (await t.ask("GET", "/api/quote"))!;
      const counts = await Promise.all([0, -5, 1.5, 9e9, "many", null].map(async (students) => (await t.begin({ students })).which));
      const names = [(await t.begin({ college: "  " })).which, (await t.begin({ college: 5 })).which];
      const domain = (await t.begin({ domain: "not an address" })).which;
      const term = (await t.begin({ term: "month" })).which;
      t.at.allow = false;
      return [
        ["wrong link", wrong.which, "link"],
        ["no link", none.which, "link"],
        ["counts", counts, Array(6).fill("students")],
        ["names", names, ["college", "college"]],
        ["domain", domain, "domain"],
        ["term", term, "request"],
        ["busy", (await t.begin()).which, "busy"],
        ["saved", t.count("SELECT COUNT(*) FROM quotes"), 0],
        ["another address is left alone", await t.ask("GET", "/pricing"), null],
      ];
    },
  },
  {
    name: "200 quotes a day, then tomorrow",
    run: async () => {
      const t = setUp();
      for (let i = 0; i < 200; i++) await t.begin();
      const over = (await t.begin()).which;
      t.at.ms = 86_400_001;
      return [["over", over, "full"], ["tomorrow", (await t.begin()).status, 201]];
    },
  },
  {
    name: "the Canvas key is checked, or said to be on, and a new college starts over",
    run: async () => {
      const t = setUp();
      const { token } = await t.begin();
      const check = async () => (await t.ask("POST", "/api/quote/key", undefined, token))!;
      const off = await check();
      t.at.key = "on";
      const on = await check();
      await check();
      const moved = (await t.ask("PATCH", "/api/quote", { college: "Other College", domain: "" }, token))!;
      const nowhere = await check();
      const said = (await t.ask("PATCH", "/api/quote", { keyOn: true }, token))!;
      return [
        ["off", [off.key, off.quote.keyOn], ["off", false]],
        ["on", [on.key, on.quote.keyOn], ["on", true]],
        ["asked Canvas only until it was on", t.at.asked, 2],
        ["moved", moved.quote.keyOn, false],
        ["no address", nowhere.which, "domain"],
        ["said", said.quote.keyOn, true],
        ["they told us", t.count("SELECT keySeen FROM quotes"), 0],
      ];
    },
  },
  {
    name: "Canvas's answers read right: on, off, and a school that sends everyone to its login page",
    run: async () => {
      const canvas = (answer: (id: string) => string | null) => (async (address: string) => {
        const to = answer(new URL(address).searchParams.get("client_id")!);
        return new Response(null, { status: to ? 302 : 400, headers: to ? { Location: to } : {} });
      }) as unknown as typeof fetch;
      const real = (id: string) => id.endsWith("2366");
      return [
        ["on", await canvasKey("a.b", canvas((id) => (real(id) ? "https://a.b/login" : null))), "on"],
        ["off", await canvasKey("a.b", canvas(() => "https://app.mytextmate.com?error=unauthorized_client")), "off"],
        ["any key", await canvasKey("a.b", canvas(() => "https://a.b/login")), "unknown"],
        ["down", await canvasKey("a.b", (async () => Promise.reject(new Error("down"))) as unknown as typeof fetch), "unknown"],
      ];
    },
  },
];

let failed = 0;
for (const { name, run } of cases) {
  const wrong = (await run()).filter(([, got, want]) => JSON.stringify(got) !== JSON.stringify(want));
  for (const [what, got, want] of wrong) console.log(`FAIL  ${name}: ${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  failed += wrong.length ? 1 : 0;
}
console.log(`${cases.length - failed}/${cases.length} passed`);
process.exitCode = failed ? 1 : 0;
