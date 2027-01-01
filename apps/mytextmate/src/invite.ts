// Referrals (referral slice 1, planned 2026-11-09, wording approved by Mr. Levine 2026-11-10; Octalysis drives:
// Humanity Hero, Social Treasure, Glowing Choice, High Five, no Black Hat). Texting "invite" gets a note and a text to
// forward with the user's own link, mytextmate.com/i/<code>. The link's page has one button that opens the friend's
// texting app with the code alone ready to send ("K7Q2", Mr. Levine, 2026-11-10), with the opt-in fine print carriers
// require, so the friend opts in themselves and nobody is texted on a friend's say-so. The page never names the
// inviter. Two groups, by whether the inviter actually gets Canvas deadlines (Mr. Levine, 2026-11-10): an inviter
// whose Canvas works, at any school, sends the Canvas wording, and their friend's code brings the Canvas link with the
// inviter's school picked; anyone else's sends the general wording, and their friend gets the welcome. Someone who once texted STOP must text START first (the carrier blocks replies
// until then); rare, and support can help (Mr. Levine, 2026-11-10).

import * as store from "./core/store";
import { payingSchools } from "./partner";
import { phoneWords } from "./textOnly";

const LINK = "mytextmate.com/i/";

// The inviter's Canvas school when they actually get Canvas deadlines (a working connection, at any school), else null.
async function workingCanvas(db: D1Database, userId: string): Promise<string | null> {
  const connection = await store.findConnection(db, userId, "canvas");
  return connection && !connection.brokenAt ? connection.domain : null;
}

// The two texts "invite" gets: a note, then one to forward as is. It says when their own list comes, by the same rule as
// the greeting (morning before noon, afternoon until 5 PM, then evening), so it's true for every inviter (Mr. Levine,
// 2026-11-10).
export async function inviteTexts(db: D1Database, userId: string): Promise<[string, string]> {
  const code = await store.inviteCodeOf(db, userId);
  const hour = Number((await store.findUser(db, userId))?.sendTime.slice(0, 2) ?? 8);
  const when = hour < 12 ? "every morning" : hour < 17 ? "every afternoon" : "every evening";
  // The note follows the group too, like the invite tip (Mr. Levine, 2026-11-10).
  return (await workingCanvas(db, userId))
    ? ["Forward the next text to a friend who'd like their deadlines texted too.", `I get my Canvas deadlines texted to me ${when}. Try it free: ${LINK}${code}`]
    : ["Forward the next text to a friend who'd like a daily list of what's coming up.", `I use MyTextMate: it texts me what's coming up ${when}. Try it free: ${LINK}${code}`];
}

// What an invite code does when a friend texts it: "canvas" with the inviter's school picked, for an inviter whose
// Canvas works, else "start", or nothing for a code nobody owns.
export async function joinWord(db: D1Database, code: string): Promise<{ word: string; place?: string } | undefined> {
  const inviter = await store.inviterOf(db, code);
  if (!inviter) return undefined;
  const school = await workingCanvas(db, inviter);
  return school ? { word: "canvas", place: school } : { word: "start" };
}

// The invite page for /i/<code>, or null for any other address. A code nobody owns still gets the page, with START
// alone, so a mistyped link isn't a dead end. Each visit to a real code is counted.
export async function invitePage(
  request: Request,
  { db, now, number, template }: { db: D1Database; now: Date; number: string; template: () => Promise<string> },
): Promise<Response | null> {
  const code = new URL(request.url).pathname.match(/^\/i\/([A-Za-z0-9]{4})\/?$/)?.[1]?.toUpperCase();
  if (!code) return null;
  const inviter = await store.inviterOf(db, code);
  if (inviter) await store.countInviteVisit(db, code, now);
  const school = inviter ? await workingCanvas(db, inviter) : null;
  // Simple and quick to take in (Mr. Levine, 2026-11-10): a headline, two short lines, one button that fits on one line,
  // and the fine print. The number shows only on a computer, which can't open a texting app from the button.
  const word = inviter ? code : "START";
  // A paying school's students are free because it pays, not because of the beta (Mr. Levine, 2026-11-10).
  const paying = payingSchools().find(({ domain }) => domain === school);
  const free = paying ? `Free for ${paying.name} students.` : "Free while in beta.";
  const title = school ? "Get your Canvas deadlines by text" : "Never forget what's coming up";
  const about = school
    ? `<p>A friend invited you. Every morning, one text with what's due. ${free}</p>`
    : "<p>A friend invited you. Text what you need to remember, and every morning get one text with what's coming up. Free while in beta.</p>";
  const sms = `sms:${number}?&body=${encodeURIComponent(word)}`;
  const body = `<h1 class="blog-post-title">${title}</h1><div class="w-richtext">${about}
<style>.invite-computer{display:none}@media (min-width:768px) and (hover:hover){.invite-computer{display:block}}</style>
<p><a href="${sms}" class="nav-link nav-button dark full-width light glowing-button w-button">Start by text</a></p>
<p class="invite-computer">On a computer? Text ${word} to ${phoneWords(number)}.</p>
<p><small>By texting ${word}, you agree to get a daily list and replies from MyTextMate. Msg &amp; data rates may apply. Reply STOP to opt out, HELP for help. <a href="/legal/terms">Terms</a> &middot; <a href="/legal/privacy">Privacy</a></small></p>`;
  return new Response(fill(await template(), title, body), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}

// The site's own page design, from the How We Use AI page, as the accessibility page is built (scripts/vpat-page.mjs).
function fill(template: string, title: string, body: string): string {
  const start = template.indexOf('<h1 class="blog-post-title">');
  const end = template.indexOf("</div></div>", template.indexOf('<div class="w-richtext">'));
  if (start < 0 || end < 0) throw new Error("public/legal/ai.html no longer has the expected layout");
  return (template.slice(0, start) + body + template.slice(end))
    .replaceAll("How MyTextMate Uses AI | MyTextMate", `${title} | MyTextMate`)
    .replace(/<link href="\/legal\/ai" rel="canonical"\/>/, '<meta name="robots" content="noindex"/>');
}
