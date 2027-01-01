// Checks a college signing itself up (ADR 0007): its price, each step, and what ends a signature. A fake D1, and no
// network.
//   npm run test:colleges

import { readFileSync } from "node:fs";
import { AGREEMENT, collegesApi, deleteOldQuotes, priceOf, sitesIn, visitorCode } from "../../src/colleges.ts";
import { canvasKey, type KeyStatus } from "../../src/integrations/canvas/key.ts";
import { payingSchools } from "../../src/partner.ts";
import { env } from "../cloudflare.mjs";
import { fakeD1 } from "../digest/fakeD1.ts";

const COLLEGE = { college: "Sample State University", domain: "sample.instructure.com", students: 5000, term: "semester" };
const SIGNER = { name: "Sam Sample", email: "sam@sample.example", start: "Fall 2027", may: true, price: 12500 };

function setUp() {
  const { db, sqlite } = fakeD1();
  const emails: { to: unknown; subject: string; text: string }[] = [];
  const at = { ms: 0, allow: true, key: "off" as KeyStatus, asked: 0, from: "one", sites: [["Sample State University", "sample.example"]] as [string, string][] };
  const ask = async (method: string, path: string, body?: unknown, token?: string) => {
    const request = new Request(`https://www.mytextmate.com${path}`, { method, headers: { ...(token && { Authorization: `Bearer ${token}` }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const response = await collegesApi(request, {
      db,
      email: { send: async (message: never) => (emails.push(message), { messageId: "1" }) } as never,
      now: new Date(Date.parse("2027-01-04T15:00:00Z") + at.ms),
      allow: async () => at.allow,
      from: at.from,
      sitesOf: async (college) => sitesIn(at.sites, college),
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
      for (let i = 0; i < 200; i++) await ((t.at.from = `visitor ${i}`), t.begin());
      t.at.from = "another";
      const over = (await t.begin()).which;
      t.at.ms = 86_400_001;
      return [["over", over, "full"], ["tomorrow", (await t.begin()).status, 201]];
    },
  },
  {
    name: "one internet address starts 5 quotes a day, kept only as a code that's cleared after a day",
    run: async () => {
      const t = setUp();
      for (let i = 0; i < 5; i++) await t.begin();
      const sixth = (await t.begin()).which;
      t.at.from = "two";
      const other = (await t.begin()).status;
      const code = (address: string, day = "2027-01-04") => visitorCode(address, "secret", new Date(`${day}T15:00:00Z`));
      const kept = async (day: string) => (await deleteOldQuotes(t.db, new Date(day)), t.count("SELECT COUNT(*) FROM quotes WHERE startedFrom IS NOT NULL"));
      return [
        ["sixth", sixth, "full"],
        ["another address", other, 201],
        ["the same address all day", (await code("203.0.113.7")) === (await code("203.0.113.7")), true],
        ["a new code tomorrow", (await code("203.0.113.7")) === (await code("203.0.113.7", "2027-01-05")), false],
        ["one home's IPv6", (await code("2001:db8:1:2:3:4:5:6")) === (await code("2001:db8:1:2:9:9:9:9")), true],
        ["another home's", (await code("2001:db8:1:2:3:4:5:6")) === (await code("2001:db8:1:3:3:4:5:6")), false],
        ["the address isn't in it", (await code("203.0.113.7")).includes("203.0.113.7"), false],
        ["an hour on", await kept("2027-01-04T16:00:00Z"), 6],
        ["a day on", await kept("2027-01-05T16:00:00Z"), 0],
      ];
    },
  },
  {
    name: "Mr. Levine's email says when the signer may not be from the college",
    run: async () => {
      const signed = async (email: string, college = COLLEGE.college) => {
        const t = setUp();
        const { token } = await t.begin({ college });
        await t.ask("POST", "/api/quote/sign", { ...SIGNER, email }, token);
        const { subject, text } = t.emails.at(-1)!;
        return [subject.includes("check who signed"), /isn't at|isn't in our list/.exec(text)?.[0] ?? ""];
      };
      return [
        ["at the college", await signed("sam@sample.example"), [false, ""]],
        ["at a part of it", await signed("sam@mail.SAMPLE.example"), [false, ""]],
        ["somewhere else", await signed("sam@elsewhere.example"), [true, "isn't at"]],
        ["a lookalike", await signed("sam@notsample.example"), [true, "isn't at"]],
        ["a college typed in by hand", await signed("sam@sample.example", "Made Up College"), [true, "isn't in our list"]],
      ];
    },
  },
  {
    name: "signing needs a name, a work email, a yes and the price on the page",
    run: async () => {
      const t = setUp();
      const { token } = await t.begin();
      const tryIt = async (more: object) => (await t.ask("POST", "/api/quote/sign", { ...SIGNER, ...more }, token))!;
      return [
        ["name", (await tryIt({ name: " " })).which, "name"],
        ["email", (await tryIt({ email: "sam" })).which, "email"],
        ["may", (await tryIt({ may: "yes" })).which, "may"],
        ["start", (await tryIt({ start: "Soon" })).which, "request"],
        ["an old price", (await tryIt({ price: 12000 })).which, "request"],
        ["nothing signed", t.count("SELECT COUNT(*) FROM signatures"), 0],
        ["signed", (await tryIt({})).quote.signed, true],
        ["twice", (await tryIt({})).which, "signed"],
        ["saved with its words", { ...t.sqlite.prepare("SELECT agreement, price, students, term, start FROM signatures").get() }, { agreement: AGREEMENT, price: 12500, students: 5000, term: "semester", start: "Fall 2027" }],
      ];
    },
  },
  {
    name: "a new price or start ends the signature, and nothing else does; after both sign, neither can change",
    run: async () => {
      const t = setUp();
      const { token } = await t.begin();
      const change = async (body: object) => (await t.ask("PATCH", "/api/quote", body, token))!;
      const sign = (more = {}) => t.ask("POST", "/api/quote/sign", { ...SIGNER, ...more }, token);
      await sign();
      const po = await change({ po: "PO 77", reviewed: true, term: "semester" });
      const year = await change({ term: "year" });
      await sign({ price: 25000 });
      const start = await change({ start: "Spring 2028" });
      await sign({ price: 25000, start: "Spring 2028" });
      t.sqlite.exec("UPDATE signatures SET countersignedAt = '2027-01-05' WHERE endedAt IS NULL");
      const late = await change({ students: 9 });
      return [
        ["a PO keeps it", [po.quote.signed, po.quote.po, po.quote.reviewed], [true, "PO 77", true]],
        ["a year ends it", [year.quote.signed, year.quote.price], [false, 25000]],
        ["a new start ends it", start.quote.signed, false],
        ["both signed", late.which, "done"],
        ["every signature is kept", t.count("SELECT COUNT(*) FROM signatures"), 3],
        ["a PO still saves", (await change({ po: "PO 78" })).quote.po, "PO 78"],
      ];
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
    name: "the last step says all five are done",
    run: async () => {
      const t = setUp();
      const { token } = await t.begin();
      await t.ask("PATCH", "/api/quote", { reviewed: true, keyOn: true }, token);
      await t.ask("POST", "/api/quote/sign", SIGNER, token);
      await t.ask("PATCH", "/api/quote", { po: "1" }, token);
      return [
        ["subject", t.emails.at(-1)!.subject, "Sample State University added its purchase order, 1 (all five done)"],
        ["emails", t.emails.length, 5],
        ["only to Mr. Levine", new Set(t.emails.map((e) => e.to)).size, 1],
        ["a line break can't reach a subject", (await t.begin({ college: "A\r\nBcc: x" })).quote.college, "A Bcc: x"],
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
  {
    name: "an unsigned quote goes after 2 years untouched, and a signed one stays",
    run: async () => {
      const t = setUp();
      await t.begin();
      const { token } = await t.begin();
      await t.ask("POST", "/api/quote/sign", SIGNER, token);
      const after = async (day: string) => (await deleteOldQuotes(t.db, new Date(day)), t.count("SELECT COUNT(*) FROM quotes"));
      return [["a year on", await after("2028-01-04"), 2], ["over two", await after("2029-01-06"), 1]];
    },
  },
  {
    name: "a college that launches pays like our partner school, and a bad one never costs it anything",
    run: async () => {
      const names = (value?: string) => {
        Object.assign(env, { PAYING_COLLEGES: value });
        return payingSchools().map(({ name }) => name);
      };
      const college = { name: "Sample", keyword: "SAMPLE", domain: "sample.instructure.com" };
      const noise = console.error;
      console.error = () => {};
      const seen = [
        ["none", names(), ["RVSU"]],
        ["one", names(JSON.stringify([college])), ["RVSU", "Sample"]],
        ["its keyword is lowercase", payingSchools()[1].keyword, "sample"],
        ["our partner's keyword stays its own", names(JSON.stringify([{ ...college, keyword: "rvsu" }])), ["RVSU"]],
        ["an unsafe one", names(JSON.stringify([{ ...college, domain: "a' OR 1" }, null, 5])), ["RVSU"]],
        ["a typo", names("[{oops"), ["RVSU"]],
        ["not a list", names("5"), ["RVSU"]],
      ];
      names();
      console.error = noise;
      return seen;
    },
  },
  {
    name: "a signature names the agreement's own date",
    run: async () => {
      const date = new Date(readFileSync("docs/college-agreement.md", "utf8").match(/^Date: (.+)$/m)![1] + " UTC").toISOString().slice(0, 10);
      return [["date", date, AGREEMENT]];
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
