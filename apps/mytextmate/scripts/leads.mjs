// The School pipeline's lead list (slice 1, Mr. Levine, 2026-11-15): every school ranked from our own data, read live
// from production each time, so it's never stale and nothing is stored. Read only: D1 counts, plus one request per top
// school to its Canvas login link to see whether the inherited key is on (as the weekly scan does).
//   npm run leads            the top 20
//   npm run leads -- 50      the top 50
// Ranked by plain signals, most telling first: students using MyTextMate there now, students who asked for it
// (`leads`), sign-ups since 2024 who haven't opted out, then all who haven't. Counts only: no student's name or words.

import https from "node:https";
import { d1 } from "./d1.mjs";

const top = Number(process.argv[2]) || 20;

const schools = d1(`
  SELECT c.domain,
    COUNT(*) AS accounts,
    SUM(u.optedOut = 0) AS reachable,
    SUM(u.optedOut = 0 AND u.signedUpAt >= '2024-01-01') AS recent,
    SUM(u.optedOut = 0 AND EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = u.id AND m.kind = 'digest' AND m.status = 'sent' AND m.createdAt >= datetime('now', '-7 days'))) AS usingNow,
    MAX(u.signedUpAt) AS lastSignUp
  FROM users AS u JOIN connections AS c ON c.userId = u.id AND c.input = 'canvas'
  GROUP BY c.domain`);
const asked = new Map(d1("SELECT domain, COUNT(*) AS n, MAX(name) AS name FROM leads GROUP BY domain").map((row) => [row.domain, row]));
const stages = new Map(d1("SELECT domain, name, stage FROM schools WHERE domain IS NOT NULL").map((row) => [row.domain, row]));

// One school under two Canvas addresses counts once.
const SAME = { "canvas.fau.edu": "fau.instructure.com" };
// Canvas's own test and demo sites, and ours, aren't schools.
const notSchool = (domain) => /lazytexts|\.test\.|\.beta\./.test(domain);
const byDomain = new Map();
for (const row of schools) {
  const domain = SAME[row.domain] ?? row.domain;
  if (notSchool(domain)) continue;
  const had = byDomain.get(domain);
  const sum = (key) => (had?.[key] ?? 0) + (row[key] ?? 0);
  byDomain.set(domain, { domain, accounts: sum("accounts"), reachable: sum("reachable"), recent: sum("recent"), usingNow: sum("usingNow"), asked: 0, lastSignUp: [had?.lastSignUp, row.lastSignUp].filter(Boolean).sort().at(-1) ?? null });
}
for (const [domain, lead] of asked) {
  const row = byDomain.get(domain) ?? { domain, accounts: 0, reachable: 0, recent: 0, usingNow: 0, lastSignUp: null };
  byDomain.set(domain, { ...row, asked: lead.n });
}
const ranked = [...byDomain.values()]
  .filter((row) => stages.get(row.domain)?.stage !== "paying")
  // Asking for it counts like a recent sign-up: both say someone there wants it lately.
  .sort((a, b) => b.usingNow - a.usingNow || b.recent + b.asked - (a.recent + a.asked) || b.reachable - a.reachable)
  .slice(0, top);

// The key, one school at a time: Canvas sends someone whose school has it off straight back to us.
const keys = new Map();
const names = new Map();
for (const row of ranked) {
  keys.set(row.domain, await keyStatus(row.domain));
  names.set(row.domain, stages.get(row.domain)?.name ?? asked.get(row.domain)?.name ?? (await canvasName(row.domain)) ?? row.domain);
}
const name = (domain) => names.get(domain);
console.log(`Lead list, ${new Date().toISOString().slice(0, 16)}Z (paying schools left out):\n`);
console.log("Rank  School                                   Now  Asked  Since 2024  Reachable  Key      Stage   Last sign-up");
ranked.forEach((row, i) => {
  console.log(
    [
      String(i + 1).padStart(4),
      name(row.domain).slice(0, 40).padEnd(40),
      String(row.usingNow).padStart(4),
      String(row.asked).padStart(6),
      String(row.recent ?? 0).padStart(11),
      String(row.reachable).padStart(10),
      keys.get(row.domain).padEnd(8),
      (stages.get(row.domain)?.stage ?? "").padEnd(7),
      row.lastSignUp?.slice(0, 10) ?? "",
    ].join("  "),
  );
});
console.log(`\n${byDomain.size} schools in all. Now: got a list in the last 7 days. Asked: picked the school without the key on.`);

// "on", "off" or "unknown", from one request to the school's Canvas login link (see scripts/canvas-key-scan.mjs).
function keyStatus(domain) {
  const url = new URL(`https://${domain}/login/oauth2/auth`);
  // The scopes legacy asks for, as the weekly scan sends them: without them Canvas answers "off" everywhere.
  const scope = ["planner/items", "courses", "users/:user_id/profile"].map((path) => `url:GET|/api/v1/${path}`).concat("url:PUT|/api/v1/users/self/course_nicknames/:course_id", "url:GET|/api/v1/users/:user_id/observees", "url:GET|/api/v1/users/:user_id/planner/items", "url:GET|/api/v1/users/self/groups").join(" ");
  url.search = new URLSearchParams({ client_id: "170000000002366", response_type: "code", redirect_uri: "https://app.mytextmate.com", scope });
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: 15_000 }, (res) => {
      res.resume();
      const location = res.headers.location ?? "";
      resolve(location.startsWith("https://app.mytextmate.com") ? "off" : res.statusCode === 302 && /\/login\b/.test(location) ? "on" : "unknown");
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve("unknown"));
  });
}

// The school's name from Canvas's public school search, by its address.
async function canvasName(domain) {
  try {
    const response = await fetch(`https://canvas.instructure.com/api/v1/accounts/search?domain=${encodeURIComponent(domain)}`, { signal: AbortSignal.timeout(10_000) });
    const found = response.ok ? await response.json() : [];
    return found.find((school) => school.domain?.toLowerCase() === domain)?.name?.trim();
  } catch {
    return undefined;
  }
}
