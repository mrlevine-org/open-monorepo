// A college signing itself up, from its price to a purchase order (ADR 0007). The pages are public/colleges.html; this is
// what they save. Whoever holds a college's link can do any step on it, so each office does its own.
//   POST  /api/quote        {college, domain, students, term}   starts a quote: gives {token, quote}
//   GET   /api/quote                                            the quote a token stands for
//   PATCH /api/quote        {college, domain, students, term, start, reviewed, keyOn, po}, any of them
//   POST  /api/quote/key                                        checks the college's Canvas key
//   POST  /api/quote/sign   {name, email, start, may}           signs the agreement
// The price formula is public, here and in the page (Mr. Levine, 2026-12-31), so the page shows a price at once. The one
// here is the one that counts.

import { newToken, TOKEN_PATTERN, tokenHash } from "./core/connect";
import { DOMAIN_PATTERN } from "./integrations/canvas/connect";
import type { KeyStatus } from "./integrations/canvas/key";

// The date on docs/college-agreement.md. Change both together, so a signature says which words it agreed to.
export const AGREEMENT = "2026-12-31";
const DAY = 86_400_000;
const PER_DAY = 200; // new quotes, all together, so a stranger can't fill the database or Mr. Levine's inbox
const PER_VISITOR = 5; // of those, from one internet address (#1461)
const MOST_STUDENTS = 500_000;
const FROM = { email: "reports@mytextmate.com", name: "MyTextMate" };
const TO = "charlie@mytextmate.com";
const PAGE = "https://www.mytextmate.com/colleges";

const PROBLEMS = {
  request: [400, "Something was missing. Please try again."],
  college: [400, "Add your college's name."],
  students: [400, "Add how many students you have."],
  domain: [400, "That doesn't look like a Canvas address. It's what you see at the top of the page in Canvas, like canvas.college.edu."],
  name: [400, "Add your name to sign."],
  email: [400, "Add your work email, so your copy reaches you."],
  may: [400, "Check the box if you're allowed to sign. If not, choose \"Someone else signs for us.\""],
  link: [404, "This link doesn't work. Check that you copied all of it, or start again."],
  done: [409, "This agreement is signed by both of us. To change it, email info@mytextmate.com."],
  signed: [409, "This agreement is already signed."],
  busy: [429, "That's a lot of changes at once. Wait a minute, then try again."],
  full: [429, "We can't start a new quote right now. Email info@mytextmate.com and we'll send yours."],
} as const;

interface Deps {
  db: D1Database;
  email: Pick<SendEmail, "send">;
  now: Date;
  allow: () => Promise<boolean>; // false when this internet address has asked too much this minute
  from: string; // a code for the internet address asking (visitorCode)
  keyOf: (domain: string) => Promise<KeyStatus>;
  sitesOf: (college: string) => Promise<string[]>; // the websites of colleges with this name, like "ucf.edu"; none when it isn't in our list
  later: (work: Promise<unknown>) => void; // finishes after the answer
}

interface Row {
  number: number;
  college: string;
  domain: string | null;
  students: number;
  term: "semester" | "year";
  price: number;
  start: string | null;
  reviewedAt: string | null;
  keyOnAt: string | null;
  po: string | null;
  signedBy: string | null;
  countersignedAt: string | null;
}
type Body = Record<string, unknown>;

// A year is $15,000 and $2 a student, rounded up to the next $1,000. A paid semester is half, and counts toward the first
// year. public/site/js/colleges.js has the same line.
export const priceOf = (students: number, term: Row["term"]): number => (Math.ceil((15000 + 2 * students) / 1000) * 1000) / (term === "semester" ? 2 : 1);

export async function collegesApi(request: Request, deps: Deps): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (!/^\/api\/quote(\/|$)/.test(pathname)) return null;
  if (!(await deps.allow())) return problem("busy");
  const asked = `${request.method} ${pathname}`;
  if (asked === "POST /api/quote") return start(await read(request), deps);

  const token = request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
  const row = TOKEN_PATTERN.test(token) ? await find(deps.db, token) : null;
  if (!row) return problem("link");
  switch (asked) {
    case "GET /api/quote":
      return json({ quote: shown(row) });
    case "PATCH /api/quote":
      return change(row, await read(request), token, deps);
    case "POST /api/quote/key":
      return checkKey(row, token, deps);
    case "POST /api/quote/sign":
      return sign(row, await read(request), token, deps);
    default:
      return problem("request");
  }
}

async function start(body: Body | null, deps: Deps): Promise<Response> {
  if (!body) return problem("request");
  const wanted = details(body);
  if (typeof wanted === "string") return problem(wanted);
  const { college, domain = null, students, term } = wanted;
  if (!college) return problem("college");
  if (!students) return problem("students");
  if (!term) return problem("request");
  const { db, now } = deps;
  const token = newToken();
  const at = now.toISOString();
  const saved = await db
    .prepare(
      `INSERT INTO quotes (tokenHash, college, domain, students, term, price, createdAt, updatedAt, startedFrom)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM quotes WHERE createdAt >= ?) < ? AND (SELECT COUNT(*) FROM quotes WHERE startedFrom = ?) < ?`,
    )
    .bind(await tokenHash(token), college, domain, students, term, priceOf(students, term), at, at, deps.from, new Date(now.getTime() - DAY).toISOString(), PER_DAY, deps.from, PER_VISITOR)
    .run();
  if (saved.meta.changes !== 1) return problem("full");
  const row = (await find(db, token))!;
  tell(deps, row, token, "opened a quote");
  return json({ token, quote: shown(row) }, 201);
}

async function change(row: Row, body: Body | null, token: string, deps: Deps): Promise<Response> {
  if (!body) return problem("request");
  const wanted = details(body);
  if (typeof wanted === "string") return problem(wanted);
  const { db, now } = deps;
  const at = now.toISOString();
  // Only what changed is saved, so two offices working at once never undo each other.
  const set: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(wanted)) if (value !== row[key as keyof Row]) set[key] = value;
  // What a signature agreed to. A change to any of it ends the signature, and none is allowed once both have signed.
  const terms = ["college", "students", "term", "start"].some((key) => key in set);
  if (terms && row.countersignedAt) return problem("done");
  if ("students" in set || "term" in set) set.price = priceOf(wanted.students ?? row.students, wanted.term ?? row.term);
  // Another college, or another Canvas, starts its own steps over.
  if ("college" in set || "domain" in set) set.keyOnAt = set.keySeen = null;
  if ("college" in set) set.reviewedAt = set.po = null;
  const news: string[] = [];
  if (body.reviewed === true && !(row.reviewedAt && set.reviewedAt !== null)) {
    set.reviewedAt = at;
    news.push("finished its IT review");
  }
  if (body.keyOn === true && !(row.keyOnAt && set.keyOnAt !== null)) {
    Object.assign(set, { keyOnAt: at, keySeen: 0 });
    news.push("says its Canvas key is on");
  }
  if (typeof body.po === "string") {
    const po = clean(body.po, 60) || null;
    if (po !== row.po) set.po = po;
    if (po && po !== row.po) news.push(`added its purchase order, ${po}`);
  }
  set.updatedAt = at;
  // The names are this code's own, never the request's: details() passes on only the ones it knows.
  const names = Object.keys(set);
  const signedByBoth = "EXISTS (SELECT 1 FROM signatures WHERE quote = number AND endedAt IS NULL AND countersignedAt IS NOT NULL)";
  const [updated] = await db.batch([
    db.prepare(`UPDATE quotes SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE number = ?${terms ? ` AND NOT ${signedByBoth}` : ""}`).bind(...Object.values(set), row.number),
    ...(terms ? [db.prepare("UPDATE signatures SET endedAt = ? WHERE quote = ? AND endedAt IS NULL AND countersignedAt IS NULL").bind(at, row.number)] : []),
  ]);
  if (updated.meta.changes !== 1) return problem("done");
  const saved = (await find(db, token))!;
  for (const what of news) tell(deps, saved, token, what);
  return json({ quote: shown(saved) });
}

async function checkKey(row: Row, token: string, deps: Deps): Promise<Response> {
  if (!row.domain) return problem("domain");
  const key = row.keyOnAt ? "on" : await deps.keyOf(row.domain);
  if (key === "on" && !row.keyOnAt) {
    const at = deps.now.toISOString();
    await deps.db.prepare("UPDATE quotes SET keyOnAt = ?, keySeen = 1, updatedAt = ? WHERE number = ? AND domain = ?").bind(at, at, row.number, row.domain).run();
    row = (await find(deps.db, token))!;
    tell(deps, row, token, "turned on its Canvas key");
  }
  return json({ key, quote: shown(row) });
}

async function sign(row: Row, body: Body | null, token: string, deps: Deps): Promise<Response> {
  const name = clean(body?.name, 100);
  const email = clean(body?.email, 200);
  const start = clean(body?.start, 20);
  if (!name) return problem("name");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return problem("email");
  if (body?.may !== true) return problem("may");
  if (!TERM.test(start)) return problem("request");
  const { db, now } = deps;
  const at = now.toISOString();
  // Only one signature at a time, and only on the price this page showed.
  if (body.price !== row.price) return problem("request");
  const [signed] = await db.batch([
    db
      .prepare(
        `INSERT INTO signatures (quote, name, email, agreement, college, students, term, price, start, signedAt)
         SELECT number, ?, ?, ?, college, students, term, price, ?, ? FROM quotes
         WHERE number = ? AND price = ? AND NOT EXISTS (SELECT 1 FROM signatures WHERE quote = quotes.number AND endedAt IS NULL)`,
      )
      .bind(name, email, AGREEMENT, start, at, row.number, row.price),
    db.prepare("UPDATE quotes SET start = (SELECT start FROM signatures WHERE quote = number AND endedAt IS NULL), updatedAt = ? WHERE number = ?").bind(at, row.number),
  ]);
  if (signed.meta.changes !== 1) return problem("signed");
  const saved = (await find(db, token))!;
  const doubt = await doubts(email, saved.college, deps);
  tell(deps, saved, token, `signed the agreement${doubt ? " (check who signed)" : ""}`, `${name} (${email}) signed. ${doubt}Anyone can type any name and address, so hear back from them at the college's own address first. Then sign it too, and send them the signed copy and the W-9.`);
  return json({ quote: shown(saved) });
}

// Why the signer may not be from the college, for Mr. Levine's email: their address isn't at its website, or we can't tell.
async function doubts(email: string, college: string, deps: Deps): Promise<string> {
  const at = email.toLowerCase().split("@")[1];
  const sites = await deps.sitesOf(college).catch(() => null);
  if (!sites) return "We couldn't look up the college's website to compare. ";
  if (!sites.length) return "This college isn't in our list, so we can't tell if that address is really theirs. ";
  return sites.some((site) => at === site || at.endsWith(`.${site}`)) ? "" : `That address isn't at the college's website, ${sites.join(" or ")}. `;
}

// The websites of every college with this name, from the list scripts/colleges.mjs makes.
export const sitesIn = (list: [string, string][], college: string): string[] => [...new Set(list.filter(([name, site]) => site && name.toLowerCase() === college.toLowerCase()).map(([, site]) => site))];

// A code for an internet address that only works for one day and can't be turned back into the address without the secret.
// An IPv6 address counts by its first half, since one home or phone has all of the second.
export async function visitorCode(address: string, secret: string, now: Date): Promise<string> {
  const who = address.includes(":") ? address.split("::")[0].split(":").slice(0, 4).join(":") : address;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const code = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`quote ${now.toISOString().slice(0, 10)} ${who}`));
  return [...new Uint8Array(code)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// A quote nobody signed is deleted once it's gone 2 years without a change (docs/security-and-privacy.md). The
// code for who started one is cleared after a day.
export async function deleteOldQuotes(db: D1Database, now: Date): Promise<void> {
  await db
    .prepare("DELETE FROM quotes WHERE updatedAt < ? AND NOT EXISTS (SELECT 1 FROM signatures WHERE quote = quotes.number)")
    .bind(new Date(now.getTime() - 2 * 365 * DAY).toISOString())
    .run();
  await db.prepare("UPDATE quotes SET startedFrom = NULL WHERE startedFrom IS NOT NULL AND createdAt < ?").bind(new Date(now.getTime() - DAY).toISOString()).run();
}

const TERM = /^(Spring|Summer|Fall) 20\d\d$/;
const clean = (value: unknown, most: number) => (typeof value === "string" ? value.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, most) : "");

// The parts of a quote a request names, or what's wrong with one.
function details(body: Body): Partial<Pick<Row, "college" | "domain" | "students" | "term" | "start">> | "college" | "students" | "domain" | "request" {
  const found: ReturnType<typeof details> = {};
  if (body.college !== undefined && !(found.college = clean(body.college, 120))) return "college";
  if (body.students !== undefined) {
    const students = Number(body.students);
    if (!Number.isInteger(students) || students < 1 || students > MOST_STUDENTS) return "students";
    found.students = students;
  }
  if (body.term !== undefined) {
    if (body.term !== "semester" && body.term !== "year") return "request";
    found.term = body.term;
  }
  if (body.domain !== undefined) {
    const domain = clean(body.domain, 200).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (domain && !DOMAIN_PATTERN.test(domain)) return "domain";
    found.domain = domain || null;
  }
  if (body.start !== undefined) {
    const start = clean(body.start, 20);
    if (!TERM.test(start)) return "request";
    found.start = start;
  }
  return found;
}

async function find(db: D1Database, token: string): Promise<Row | null> {
  return db
    .prepare(
      `SELECT q.number, q.college, q.domain, q.students, q.term, q.price, q.start, q.reviewedAt, q.keyOnAt, q.po, s.name AS signedBy, s.countersignedAt
       FROM quotes AS q LEFT JOIN signatures AS s ON s.quote = q.number AND s.endedAt IS NULL WHERE q.tokenHash = ?`,
    )
    .bind(await tokenHash(token))
    .first<Row>();
}

const named = (row: Row) => `MTM-${1000 + row.number}`;
const steps = (row: Row) => ({ reviewed: !!row.reviewedAt, keyOn: !!row.keyOnAt, signed: !!row.signedBy, countersigned: !!row.countersignedAt, po: row.po ?? "" });

// What the page gets. Both prices, so choosing a semester or a year shows at once.
function shown(row: Row) {
  const { college, domain, students, term, price, start } = row;
  const prices = { semester: priceOf(students, "semester"), year: priceOf(students, "year"), [term]: price };
  return { number: named(row), college, domain, students, term, price, prices, start, ...steps(row) };
}

// An email to Mr. Levine, the only address the binding allows. A failed one is logged, and never stops the college.
function tell(deps: Deps, row: Row, token: string, what: string, more = ""): void {
  const { reviewed, keyOn, signed, po } = steps(row);
  const done = [["Price", true], ["IT review", reviewed], ["Canvas key", keyOn], ["Agreement", signed], ["Purchase order", !!po]] as const;
  const all = done.every(([, is]) => is);
  const text = [
    `${row.college} ${what}.`,
    ...(more ? [more] : []),
    ...(all ? ["All five steps are done. Next: sign if you haven't, then launch them."] : []),
    "",
    `Quote ${named(row)}: $${row.price.toLocaleString("en-US")} for one ${row.term}, ${row.students.toLocaleString("en-US")} students`,
    ...done.map(([step, is]) => `${is ? "Done" : "Waiting"}: ${step}`),
    "",
    `Their checklist: ${PAGE}#${token}`,
  ].join("\n");
  const subject = `${row.college} ${what}${all ? " (all five done)" : ""}`;
  deps.later(deps.email.send({ to: TO, from: FROM, subject, text }).catch((error: unknown) => console.error(`Quote ${named(row)}'s email failed: ${error instanceof Error ? error.message : String(error)}`)));
}

async function read(request: Request): Promise<Body | null> {
  try {
    const body = (await request.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Body) : null;
  } catch {
    return null;
  }
}
const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
function problem(which: keyof typeof PROBLEMS): Response {
  const [status, words] = PROBLEMS[which];
  return json({ problem: words, which }, status);
}
