// Which schools have turned on the inherited Canvas developer key. No login: the school list is Canvas's public
// "find my school" search, and each school gets one request to its Canvas login link.
//   npm run canvas-scan                                  every school, results saved to canvas-schools.json in the temp folder
//   npm run canvas-scan -- <school>.instructure.com ...      only these addresses, printed
// Canvas sends a student whose school has the key on to its login page, and one whose school has it off back to us
// with error=unauthorized_client.

import { writeFileSync } from "node:fs";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLIENT_ID = "170000000002366";
// Some Canvas sites send every visitor to their login page whatever the key, so an "on" is only real when a key that
// doesn't exist is refused (our partner school's answers it with invalid_client).
const MADE_UP_CLIENT_ID = "170000000099999";
const REDIRECT = "https://app.mytextmate.com";
// The same scopes legacy requests (legacy's controllers/connect/canvas/scopes.ts).
const SCOPES = [
  "url:GET|/api/v1/planner/items",
  "url:GET|/api/v1/courses",
  "url:GET|/api/v1/users/:user_id/profile",
  "url:PUT|/api/v1/users/self/course_nicknames/:course_id",
  "url:GET|/api/v1/users/:user_id/observees",
  "url:GET|/api/v1/users/:user_id/planner/items",
  "url:GET|/api/v1/users/self/groups",
].join(" ");
const AT_ONCE = 8;

async function allSchools() {
  const schools = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://canvas.instructure.com/api/v1/accounts/search?per_page=100&page=${page}`);
    if (!res.ok) throw new Error(`school search page ${page}: ${res.status}`);
    const batch = await res.json();
    if (!batch.length) return schools;
    schools.push(...batch);
  }
}

// A plain https request, not fetch: Node's fetch labels every request as a script call (sec-fetch-mode: cors), which
// Canvas refuses here. A plain request carries no such label, like curl.
function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 15_000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, location: res.headers.location ?? "", body }));
    });
    // A hard limit: the socket timeout alone never fires for a server that trickles data or a lookup that hangs.
    const timer = setTimeout(() => req.destroy(new Error("timeout")), 15_000);
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.on("close", () => clearTimeout(timer));
  });
}

async function ask(domain, clientId) {
  const url = new URL(`https://${domain}/login/oauth2/auth`);
  url.search = new URLSearchParams({ client_id: clientId, response_type: "code", redirect_uri: REDIRECT, scope: SCOPES });
  const { status, location, body } = await get(url);
  if (location.startsWith(REDIRECT)) return { status: "off", detail: new URL(location).searchParams.get("error") };
  if (status === 302 && /\/login\b/.test(location)) return { status: "on" };
  return { status: "unknown", detail: `${status} ${location || body.slice(0, 120)}` };
}

async function probe(domain) {
  try {
    const result = await ask(domain, CLIENT_ID);
    if (result.status === "on" && (await ask(domain, MADE_UP_CLIENT_ID)).status === "on") {
      return { status: "unknown", detail: "login page for any key" };
    }
    return result;
  } catch (e) {
    return { status: "error", detail: String(e.code ?? e.message) };
  }
}

const only = process.argv.slice(2);
if (only.length) {
  for (const domain of only) console.log(domain, await probe(domain));
  process.exit(0);
}

const schools = await allSchools();
const clean = (domain) => domain?.trim().toLowerCase();
const domains = [...new Set(schools.map((s) => clean(s.domain)).filter(Boolean))];
console.log(`${schools.length} schools on ${domains.length} addresses`);

const results = new Map();
let next = 0;
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    while (next < domains.length) {
      const domain = domains[next++];
      results.set(domain, await probe(domain));
      if (results.size % 500 === 0) console.log(`${results.size} of ${domains.length}`);
    }
  }),
);

const rows = schools.map((s) => ({ name: s.name.trim(), domain: clean(s.domain), ...results.get(clean(s.domain)) }));
const file = join(tmpdir(), "canvas-schools.json");
writeFileSync(file, JSON.stringify(rows, null, 1));
const counts = {};
for (const r of results.values()) counts[r.status] = (counts[r.status] ?? 0) + 1;
console.log(counts);
console.log(`saved to ${file}`);
