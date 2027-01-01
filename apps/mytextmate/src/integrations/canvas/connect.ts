import { type Connect, LINK_MS, newToken, PRICE_STEP, setupLink, TOKEN_PATTERN, type Unpaid } from "../../core/connect";
import { encrypt } from "../../core/crypto";
import type { Pull } from "../../core/digest";
import type { Output } from "../../core/output";
import { textUser } from "../../core/send";
import * as store from "../../core/store";
import { connectedText, connectedUnpaidText } from "../../core/format";
import { ICON_LINKS } from "../../icons";
import { partner, payingSchools } from "../../partner";

// Connecting a student's Canvas with the developer key inherited from legacy (roadmap step 8).
// Texting "canvas" gets a link to a school picker, which sends the student to their school's Canvas login.

// Public: it's in every Canvas login link.
export const CANVAS_CLIENT_ID = "170000000002366";
// Canvas sends the student back here. The key accepts only this exact address, with no path (tested 2026-10-25), and
// beta's, where links made before legacy retired (2026-11-12) still finish: a login returns to the address it started on.
export const RETURN = "https://app.mytextmate.com";
const BETA = "https://beta.mytextmate.com";
// Canvas checks that a code is swapped with the same return address its login asked for.
function returnFor(url: URL): string {
  return url.origin === BETA ? BETA : RETURN;
}
// Canvas answers 403 "not provided a valid user agent" to an API call without one, and a Worker's fetch sends none
// (found 2026-10-30, after every pull from the Worker failed). Its token requests don't check, but get it too.
export const USER_AGENT = "MyTextMate (https://app.mytextmate.com)";
// The same scopes legacy requests (legacy's controllers/connect/canvas/scopes.ts). The key refuses a login without them.
export const SCOPES = [
  "url:GET|/api/v1/planner/items",
  "url:GET|/api/v1/courses",
  "url:GET|/api/v1/users/:user_id/profile",
  "url:PUT|/api/v1/users/self/course_nicknames/:course_id",
  "url:GET|/api/v1/users/:user_id/observees",
  "url:GET|/api/v1/users/:user_id/planner/items",
  "url:GET|/api/v1/users/self/groups",
].join(" ");
const FIRST_PULL_RETRY_MS = 3_000;
// Canvas's public "find my school" search, which allows calls from any page.
const SCHOOL_SEARCH = "https://canvas.instructure.com/api/v1/accounts/search";
export const DOMAIN_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

// What the Canvas pages need: the database, the time, the key's secret, the key that encrypts saved tokens, the
// outputs that text the student, and the pull that brings in their assignments.
export interface CanvasPageContext {
  db: D1Database;
  now: Date;
  clientSecret: string;
  connectionsKey: string;
  outputs: Record<string, Output>;
  pull: Pull;
  // A fresh link to the student's settings page, offered once Canvas connects (settings page slice 4, 2026-11-10).
  settingsLink?: (userId: string) => Promise<string>;
  unpaid?: Unpaid | null;
}

export const canvasConnect: Connect = {
  word: "canvas",
  label: "Canvas",
  url: (token) => `${RETURN}/canvas/${token}`,
  get places() {
    return Object.fromEntries(payingSchools().map(({ keyword, domain }) => [keyword, domain]));
  },
};

// The Canvas pages on app.mytextmate.com (and beta, for links made before legacy retired), or null for any other address.
//   /canvas/<token>                  the school picker
//   /canvas/<token>/go?domain=...&name=...   saves the school, then on to its Canvas login
//   /?state=<token>&code=...                 where Canvas sends the student back
export async function canvasPage(request: Request, context: CanvasPageContext): Promise<Response | null> {
  const { db, now } = context;
  const url = new URL(request.url);
  const path = url.pathname.match(/^\/canvas\/([^/]+)(\/go)?$/);
  if (path) {
    const [, token, go] = path;
    const link = TOKEN_PATTERN.test(token) ? await store.findLink(db, token, canvasConnect.word) : null;
    if (!link) return page(EXPIRED, 404);
    if (link.usedAt) return page(await usedPage(db, link.userId));
    if (Date.parse(link.expiresAt) <= now.getTime()) return page(EXPIRED, 404);
    if (!go) return page(picker(token, link.domain ? schoolOf(link.domain) : await knownSchool(db, link.userId)));
    const domain = url.searchParams.get("domain")?.toLowerCase() ?? "";
    if (!DOMAIN_PATTERN.test(domain)) return page(`<h1>That's not a Canvas address</h1><p><a href="/canvas/${token}">Pick your school again</a>.</p>`, 400);
    await store.setLinkDomain(db, token, domain, url.searchParams.get("name")?.trim().slice(0, 200) || null);
    return Response.redirect(loginUrl(domain, token, returnFor(url)), 302);
  }

  // Canvas sends the student back here, with the link's token as state, so legacy never sees it.
  const state = url.pathname === "/" ? url.searchParams.get("state") : null;
  if (state !== null) {
    const link = TOKEN_PATTERN.test(state) ? await store.findLink(db, state, canvasConnect.word) : null;
    if (!link) return page(EXPIRED, 404);
    if (link.usedAt) return page(await usedPage(db, link.userId));
    // A link starts within its hour, but Canvas's return is honored for a day once a school was picked: a login can take
    // longer (a password reset, two-factor), and Canvas's code shows it's the student's own Canvas (decided 2026-11-04,
    // after 3 of 4 lost logins came back 30 minutes to 2 hours after their link expired).
    const expired = Date.parse(link.expiresAt) <= now.getTime();
    if (expired && !(link.domain && now.getTime() - Date.parse(link.createdAt) < RETURN_GRACE_MS)) return page(EXPIRED, 404);
    // A school without the key: say so, offer texting, and save the student as a lead (decided 2026-10-26).
    if (url.searchParams.get("error") === "unauthorized_client" && link.domain) {
      await store.saveLead(db, { userId: link.userId, domain: link.domain, name: link.domainName });
      return page(noKey(link.domainName ?? link.domain));
    }
    const code = url.searchParams.get("code");
    if (url.searchParams.has("error") || !code || !link.domain) return page(DIDNT_CONNECT);
    return connect(context, { token: state, userId: link.userId, domain: link.domain, code, back: returnFor(url) });
  }
  return null;
}

// A school's Canvas login for someone who picked it in the app (#1335), where the app has already asked who they are and
// which school. Null for one without the key on.
export async function canvasLogin(db: D1Database, userId: string, domain: unknown, now: Date): Promise<string | null> {
  if (typeof domain !== "string" || !Object.hasOwn(KNOWN_SCHOOLS, domain)) return null;
  const token = newToken();
  await store.createLink(db, token, { userId, purpose: canvasConnect.word, expiresAt: new Date(now.getTime() + LINK_MS) });
  await store.setLinkDomain(db, token, domain, KNOWN_SCHOOLS[domain]);
  return loginUrl(domain, token, RETURN);
}

// Swaps Canvas's one-time code for the student's tokens, saves them encrypted, and texts them that it worked.
// The link is used first, so a page loaded twice can't connect twice; if Canvas then refuses, they text for a new one.
async function connect(
  { db, now, clientSecret, connectionsKey, outputs, pull, settingsLink, unpaid }: CanvasPageContext,
  { token, userId, domain, code, back }: { token: string; userId: string; domain: string; code: string; back: string },
): Promise<Response> {
  if (!(await store.useLink(db, token, now))) return page(USED);
  let tokens: CanvasTokens;
  try {
    tokens = await exchangeCode(domain, code, clientSecret, back);
  } catch (error) {
    console.error(`Canvas connect for ${userId} at ${domain} failed: ${error instanceof Error ? error.message : String(error)}`);
    return page(DIDNT_CONNECT, 502);
  }
  await store.saveConnection(db, {
    userId,
    input: canvasConnect.word,
    domain,
    accountId: tokens.user?.id === undefined ? null : String(tokens.user.id),
    accessToken: await encrypt(connectionsKey, tokens.access_token),
    refreshToken: tokens.refresh_token ? await encrypt(connectionsKey, tokens.refresh_token) : null,
    expiresAt: tokens.expires_in ? new Date(now.getTime() + tokens.expires_in * 1000).toISOString() : null,
  });
  const user = await store.findUser(db, userId);
  const guest = await store.isGuest(db, userId); // setting up, with no number to text yet
  if (user && !guest) await textUser(db, outputs, { userId, kind: "notice", body: unpaid && (await unpaid.is(user)) ? connectedUnpaidText(canvasConnect.label, await setupLink(db, unpaid, userId, now, PRICE_STEP)) : connectedText(user.sendTime, user.skipDays), actions: "connected" }); // connecting counts as active (src/core/active.ts)
  if (payingSchools().some((school) => school.domain === domain)) await saveSchoolProfile(db, userId, domain, tokens.access_token);
  // The first pull right away, so "what's coming up" shows assignments before the next digest. Canvas once refused the
  // first request with a 403 less than a second after the login was made, and the same login worked minutes later
  // (2026-10-29), so a failed first pull gets one more try a few seconds on.
  const failed = (error: unknown) => `First Canvas pull for ${userId} failed: ${error instanceof Error ? error.message : String(error)}`;
  await pull(db, userId, now).catch(async (error) => {
    console.warn(`${failed(error)}, retrying in ${FIRST_PULL_RETRY_MS / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, FIRST_PULL_RETRY_MS));
    await pull(db, userId, now).catch((again) => console.error(failed(again)));
  });
  return page(connectedPage(guest ? null : settingsLink && (await settingsLink(userId).catch(() => null))));
}

// Our partner school's weekly usage report lists each student by legal name and school email (school reports,
// 2026-11-06). Only its students' Canvas profiles are read, as the privacy notice says.
// Reads the student's Canvas profile (a scope the key already has) for their legal name and school email. A failure
// only leaves the report's row as it was, so it never stops the connection.
async function saveSchoolProfile(db: D1Database, userId: string, domain: string, accessToken: string): Promise<void> {
  try {
    const response = await fetch(`https://${domain}/api/v1/users/self/profile`, {
      headers: { Authorization: `Bearer ${accessToken}`, "User-Agent": USER_AGENT },
    });
    if (!response.ok) throw new Error(`${response.status} ${(await response.text()).slice(0, 200)}`);
    const profile = (await response.json()) as { name?: string; primary_email?: string };
    await store.setSchoolProfile(db, userId, { legalName: profile.name?.trim() || null, schoolEmail: profile.primary_email?.trim() || null });
  } catch (error) {
    console.error(`Canvas profile for ${userId} at ${domain} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// Canvas's answer to a token request (its OAuth2 docs): the access token lasts an hour, the refresh token until revoked.
interface CanvasTokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number; // seconds
  user?: { id: number | string; name?: string };
}

async function exchangeCode(domain: string, code: string, clientSecret: string, back: string): Promise<CanvasTokens> {
  const response = await fetch(`https://${domain}/login/oauth2/token`, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: CANVAS_CLIENT_ID, client_secret: clientSecret, redirect_uri: back, code }),
  });
  // Canvas's error bodies name the problem (like "invalid_grant") and never hold a token, so they're safe to log.
  if (!response.ok) throw new Error(`token request: ${response.status} ${(await response.text()).slice(0, 200)}`);
  const tokens = (await response.json()) as CanvasTokens;
  if (!tokens.access_token) throw new Error("token request: no access_token");
  return tokens;
}

// Canvas refuses the key for this school ("unauthorized_client"). Texting works anywhere.
function noKey(school: string): string {
  return `<h1>${escapeHtml(school)} hasn't turned on MyTextMate yet</h1>
<p>Each school picks which apps can connect to Canvas, and yours hasn't added MyTextMate. I've noted that you asked.</p>
<p>Until then, text me your assignments and I'll put them on your list, like "bio essay due fri".</p>`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function loginUrl(domain: string, token: string, back: string): string {
  const url = new URL(`https://${domain}/login/oauth2/auth`);
  url.search = new URLSearchParams({ client_id: CANVAS_CLIENT_ID, response_type: "code", redirect_uri: back, state: token, scope: SCOPES }).toString();
  return url.toString();
}

const CANVAS_AGAIN = 'Text "canvas" to MyTextMate for a new link.';
const EXPIRED = `<h1>This link has expired</h1><p>Links work for 20 hours. ${CANVAS_AGAIN}</p>`;
const USED = `<h1>This link was already used</h1><p>If Canvas connected, MyTextMate texted you. If not, text "canvas" for a new link.</p>`;
const DIDNT_CONNECT = `<h1>Canvas didn't connect</h1><p>${CANVAS_AGAIN}</p>`;
const CONNECTED = "<h1>Canvas is connected</h1><p>Your assignments will show up on your daily list. You can close this page.</p>";
// With the settings page's link, optional: set and forget (Mr. Levine, 2026-11-10).
function connectedPage(settings: string | null | undefined): string {
  if (!settings) return CONNECTED;
  return `<h1>Canvas is connected</h1><p>Your assignments will show up on your daily list.</p>
<a class="known" href="${escapeHtml(settings)}">Review your settings</a>
<p>Pick when your list comes and which classes it shows, or close this page. The usual settings work fine.</p>`;
}
// A used link opened again, often hours later in an old tab: say it worked if it did (decided 2026-11-04, after 2
// connected students saw "expired").
const STILL_CONNECTED = "<h1>Canvas is connected</h1><p>You can close this page.</p>";
const RETURN_GRACE_MS = 24 * 60 * 60_000;

async function usedPage(db: D1Database, userId: string): Promise<string> {
  const connection = await store.findConnection(db, userId, canvasConnect.word);
  return connection && !connection.brokenAt ? STILL_CONNECTED : USED;
}

// Names for the button ("Continue with ..."): every school with the key on, as Canvas's own school search names it
// (`npm run canvas-scan`, 2026-11-10: 25 schools), without "- Parents" or "(students)" where a district lists one
// address twice. A student can connect only where the key is on, so this covers every working connection, including a
// friend's link picked from their inviter's school. From code, never from a student's pick, which anyone can type. Any
// other school shows its Canvas address; after each scan, add any new school with the key on here.
export const KNOWN_SCHOOLS: Record<string, string> = {
  "aa.instructure.com": "Albuquerque Academy",
  "axionlearning.instructure.com": "Axion Learning",
  "coahomacc.instructure.com": "Coahoma CC",
  "colemancarroll.instructure.com": "Archbishop Coleman F. Carroll High School",
  "elkhills.instructure.com": "Elk Hills School District",
  "excelsum.instructure.com": "Excelsum School",
  "fau.instructure.com": "Florida Atlantic University",
  "fgcu.instructure.com": "Florida Gulf Coast University",
  "foundershield.instructure.com": "Founder Shield",
  "lamphereschools.instructure.com": "Lamphere Schools",
  "lasmontanashigh.instructure.com": "Las Montanas Charter High School",
  "lpsmt.instructure.com": "Park High School District",
  "lunenburgcountyschools.instructure.com": "Lunenburg County Schools",
  "manhattanschool.instructure.com": "Manhattan School of Computer Technology",
  "nocotrainingonline.instructure.com": "Northern Colorado Training Institute",
  "palestineisd.instructure.com": "Palestine ISD",
  "pekinhigh.instructure.com": "Pekin CSD 303",
  "pxu.instructure.com": "Phoenix Union",
  "tci.instructure.com": "Te Kupenga Catholic Theological College",
  "tulane.instructure.com": "Tulane University",
  "ugb.instructure.com": "Universidad Gerardo Barrios",
  "vfohs.instructure.com": "Valley Forge Military Academy Online High School",
  "waadeducation.instructure.com": "Waad Academy",
  "webcourses.ucf.edu": "University of Central Florida",
  "wpanc.instructure.com": "Wayne Preparatory Academy",
};

// The school a link already has (texted its keyword, or picked before), else the school of the student's earlier
// connection, working or not, else our partner school, where nearly every student who connects is (Mr. Levine, 2026-11-09), so
// connecting is one tap (an invited student searched 4 times without picking one, 2026-11-03). The search for a
// different school stays below the button.
async function knownSchool(db: D1Database, userId: string): Promise<{ domain: string; name: string } | null> {
  const connection = await store.findConnection(db, userId, canvasConnect.word);
  const domain = connection?.domain ?? partner()?.domain;
  return domain ? schoolOf(domain) : null;
}

export function schoolOf(domain: string): { domain: string; name: string } {
  return { domain, name: KNOWN_SCHOOLS[domain] ?? domain };
}

// Schools come straight from Canvas's search as the student types. Names are set as text, never as HTML. A student
// with a known school gets it as a button first, and the search for a different one. The note under the search is a
// status, so screen readers announce "Searching...", how many schools were found, or none (WCAG 4.1.3, 2026-11-06).
function picker(token: string, known: { domain: string; name: string } | null): string {
  const button = known
    ? `<a class="known" href="/canvas/${token}/go?${escapeHtml(new URLSearchParams({ domain: known.domain, name: known.name }).toString())}">Continue with ${escapeHtml(known.name)}</a>
<p>Different school? Find it here.</p>`
    : "";
  // An example of what to type: our partner school, short, as its students would say it.
  const example = KNOWN_SCHOOLS[partner()?.domain ?? ""]?.replace(/ University$/, "");
  return `<h1>Connect Canvas</h1>
${button}
<label for="school">Find your school</label>
<input id="school" type="search" autocomplete="off"${known ? "" : " autofocus"} placeholder="${example ? `Like ${escapeHtml(example)}` : "Your school's name"}">
<p id="note" role="status"></p>
<ul id="schools"></ul>
<script>
const input = document.getElementById("school"), list = document.getElementById("schools"), note = document.getElementById("note");
let timer, latest = 0;
input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 250); });
async function search() {
  const name = input.value.trim(), mine = ++latest;
  if (name.length < 2) { list.replaceChildren(); note.textContent = ""; return; }
  note.textContent = "Searching...";
  try {
    const response = await fetch("${SCHOOL_SEARCH}?per_page=20&name=" + encodeURIComponent(name));
    const schools = await response.json();
    if (mine !== latest) return;
    list.replaceChildren(...schools.map((school) => {
      const link = document.createElement("a");
      link.href = "/canvas/${token}/go?domain=" + encodeURIComponent(school.domain) + "&name=" + encodeURIComponent(school.name);
      link.textContent = school.name;
      const domain = document.createElement("small");
      domain.textContent = school.domain;
      link.append(domain);
      const item = document.createElement("li");
      item.append(link);
      return item;
    }));
    note.textContent = !schools.length ? "No school by that name. Try part of it."
      : schools.length === 1 ? "1 school found."
      : schools.length < 20 ? schools.length + " schools found."
      : "20 or more schools found. Type more of the name to narrow it.";
  } catch {
    if (mine === latest) note.textContent = "Search isn't working right now. Try again in a minute.";
  }
}
</script>`;
}

// The card a texted link shows in Messages (Mr. Levine, 2026-11-05: his own crop of the site's hero, the student on the swirl, 1200x460). Fetching
// it only shows the page: a link is used up only when Canvas sends the student back.
const PREVIEW = `<meta property="og:title" content="Connect Canvas to MyTextMate">
<meta property="og:description" content="Get your Canvas deadlines in one text each morning.">
<meta property="og:site_name" content="MyTextMate">
<meta property="og:type" content="website">
<meta property="og:image" content="https://app.mytextmate.com/site/img/og-canvas.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="460">
<meta property="og:image:alt" content="MyTextMate's mascot carrying Canvas deadlines to a student's phone">
<meta name="twitter:card" content="summary_large_image">`;

// The token is in the address, so no page sends it on (no-referrer), and none is cached or indexed.
// Only this page's own script and style run: each response gets a fresh nonce (from the first monthly scan, 2026-11-05).
function page(body: string, status = 200): Response {
  const nonce = newToken();
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${ICON_LINKS}
<title>Connect Canvas to MyTextMate</title>
${PREVIEW}
<style nonce="${nonce}">
  body { font: 18px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 32rem; padding: 1.5rem 1rem; color: #1a1a1a; background: #fff; }
  h1 { font-size: 1.5rem; }
  label { display: block; font-weight: 600; margin-bottom: 0.5rem; }
  input { box-sizing: border-box; width: 100%; font: inherit; padding: 0.75rem; border: 1px solid #888; border-radius: 0.5rem; }
  ul { list-style: none; padding: 0; }
  li a { display: block; padding: 0.75rem 0; border-bottom: 1px solid #ddd; color: #0b57d0; text-decoration: none; }
  small { display: block; color: #555; font-size: 0.85rem; }
  a.known { display: block; text-align: center; padding: 0.9rem; border-radius: 0.5rem; background: #0b57d0; color: #fff; text-decoration: none; font-weight: 600; }
  @media (prefers-color-scheme: dark) {
    body { color: #eee; background: #121212; }
    input { background: #1e1e1e; color: #eee; }
    li a { color: #8ab4f8; border-color: #333; }
    small { color: #aaa; }
    a.known { background: #8ab4f8; color: #121212; }
  }
</style>
</head>
<body>
${body.replace("<script>", `<script nonce="${nonce}">`)}
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; img-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src ${new URL(SCHOOL_SEARCH).origin}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
