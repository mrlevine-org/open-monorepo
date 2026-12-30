// A text that's just an input's word ("canvas") gets a one-time link to connect that input, without the AI
// (decided 2026-10-28). An input integration provides the word and the link, so the core never knows the company.

import { oneEditApart } from "./keywords";
import { createLink, type User } from "./store";

export interface Connect {
  word: string; // the whole text that asks for the link, in any case, e.g. "canvas"
  label: string; // e.g. "Canvas"
  url(token: string): string;
  // Words that ask for the link with a place already chosen, e.g. a school's short name for its Canvas address (a Canvas
  // announcement tells partner-school students to text the school's name, decided 2026-11-03).
  places?: Record<string, string>;
}

// How long a link works: 20 hours (Mr. Levine, 2026-11-06), WCAG 2.2.1's limit for a time limit no one has to
// extend, so a student who needs longer (a screen reader, a password reset, a busy day) never races it. It was 1 hour
// (2026-10-28); whoever holds the phone can text for a new link anyway, so a longer one adds little risk.
export const LINK_MS = 20 * 60 * 60_000;
// "Recently" for the follow-ups to a link: a second word within an hour gets a new link (to switch accounts), and
// within an hour of one, "did it connect" counts as a question about connecting.
export const RECENT_MS = 60 * 60_000;

// A text as a one-word ask: any case, with spaces around it or a "." or "!" after it ("Canvas!", " SETTINGS").
function asWord(body: string): string {
  return body.trim().toLowerCase().replace(/[.!]+$/, "");
}

// The settings page (settings page slice 1, planned 2026-11-06): texting "settings" gets a one-time link to it, like
// "canvas", without the AI. The link works for LINK_MS and can be opened again until then, since it only shows things.
export const SETTINGS_WORD = "settings";

export function asksForSettings(body: string): boolean {
  return asWord(body) === SETTINGS_WORD;
}

export function settingsText(url: string): string {
  return `See your settings and how your next list will look. The link works for 20 hours: ${url}`;
}

// Someone new who hasn't subscribed, once subscriptions are on (ADR 0006, #1368): they get no daily list, and their
// texts link to setup, or straight to the price at its last step.
export interface Unpaid {
  is(user: User): Promise<boolean>;
  isFree(domain: string | undefined): boolean; // a school that pays for its students
  url(token: string, step?: number): string;
}
export const PRICE_STEP = 7;

// Setup opens with the same kind of link as the settings.
export async function setupLink(db: D1Database, unpaid: Unpaid, userId: string, now: Date, step?: number): Promise<string> {
  const token = newToken();
  await createLink(db, token, { userId, purpose: SETTINGS_WORD, expiresAt: new Date(now.getTime() + LINK_MS) });
  return unpaid.url(token, step);
}

// Referrals (referral slice 1, 2026-11-10): texting "invite" gets a text to forward with the user's own link, without
// the AI. The invite page has the friend text a word and the code ("<SCHOOL> K7Q2", "START K7Q2"): the word does what it
// does alone, and the code says who invited them.
export const INVITE_WORD = "invite";

export function asksForInvite(body: string): boolean {
  return asWord(body) === INVITE_WORD;
}

// A text that's only an invite code ("K7Q2"): the invite page has a friend text just that (Mr. Levine, 2026-11-10).
export function codeOf(body: string): string | undefined {
  const text = asWord(body);
  return /^[a-hj-np-z2-9]{4}$/.test(text) ? text.toUpperCase() : undefined;
}

export function joinOf(body: string, connects: Connect[]): { word: string; code: string } | undefined {
  const match = asWord(body).match(/^([a-z0-9]+)\s+([a-z0-9]{4})$/);
  const known = match && (match[1] === "start" || connects.some((connect) => Object.hasOwn(connect.places ?? {}, match[1])));
  return known ? { word: match[1], code: match[2].toUpperCase() } : undefined;
}

// The input a text asks to connect, and the place it named, if any.
export function connectOf(body: string, connects: Connect[]): { connect: Connect; place?: string } | undefined {
  const text = asWord(body);
  for (const connect of connects) {
    if (connect.word === text) return { connect };
    const place = connect.places?.[text];
    if (place) return { connect, place };
  }
  return placeTypo(text, connects);
}

// A short ask for one's Canvas assignments ("assignments", "my canvas assignments", "what homework is due today?"), with
// no number or weekday that would make it something to save: from someone without working Canvas it means the link, like
// "canvas" (reflect 2026-11-19: a first "assignments" became a to-do named "Assignments", and "my canvas assignments"
// then showed that to-do). The caller checks the connection.
const ASSIGNMENTS = /\b(assignments?|homework|hw|canvas)\b/i;
const NOT_AN_ASK = /\d|\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b|\b(done|finished|submitted|turned|hide|show|delete|remove|remind|stop|work\w*|connect\w*|link\w*|log\w*)\b/i;

export function asksForAssignments(body: string): boolean {
  const words = body.trim().split(/\s+/);
  return words.length <= 8 && ASSIGNMENTS.test(body) && !NOT_AN_ASK.test(body);
}

// A typo of a place's code counts as the code only when it can mean just that one (Mr. Levine, 2026-11-20, after a
// student's typo waited 9 seconds on the AI and they resent the keyword twice): one letter off (wrong, missing, extra, or two
// swapped), from a code of 4 or more letters, and no other code one letter away. More school and promo codes may come,
// and a short or look-alike one ("FAU", "FIU") stays exact.
export const TYPO_MIN = 4;
function placeTypo(text: string, connects: Connect[]): { connect: Connect; place: string } | undefined {
  if (!/^[a-z0-9]+$/.test(text)) return undefined;
  const near = connects.flatMap((connect) =>
    Object.entries(connect.places ?? {}).filter(([code]) => oneEditApart(text, code)).map(([code, place]) => ({ connect, code, place })),
  );
  return near.length === 1 && near[0].code.length >= TYPO_MIN ? { connect: near[0].connect, place: near[0].place } : undefined;
}

// A word whose typo should count as a code, for the park (src/parkData.ts reads users.source): the code itself.
export function placeCodeOf(connect: Connect, place: string): string | undefined {
  return Object.keys(connect.places ?? {}).find((code) => connect.places?.[code] === place);
}

// A repeat ask for a link within 2 minutes of one gets nothing (Mr. Levine, 2026-11-20, after 3 links in one second):
// the link they just got still works.
export const REPEAT_MS = 2 * 60_000;

// A yes to an invite means the word it asks for: the invite asks one question ("Want your deadlines texted again?
// Reply CANVAS ..."), and students answer the question and skip the instructions (decided 2026-11-05, after 2 of 3
// invited students who replied "Yes" got silence and never came back).
const YES = /^(y|ya|yah|ye|yes+|yea+h?|yep|yup|sure|ok|okay|please|yes please|yes pls)$/;

export function connectOfYes(body: string, invite: string | null, connects: Connect[]): { connect: Connect; place?: string } | undefined {
  if (!invite || !YES.test(asWord(body))) return undefined;
  // Only a text that asks for the word ("Reply CANVAS"), not one that names it ("Your Canvas is connected").
  const connect = connects.find((each) => new RegExp(`\\breply ${each.word}\\b`, "i").test(invite));
  return connect && { connect };
}

export function connectText(connect: Connect, token: string): string {
  return `Connect ${connect.label} here. The link works for 20 hours: ${connect.url(token)}`;
}

// Replies that know the connection's status (decided 2026-11-04, after 2 students with a working login got a link they
// didn't need, and "did it connect" got silence).
// A second word within an hour gets the link, to switch accounts (Mr. Levine, 2026-11-04).
export function alreadyConnectedText(connect: Connect): string {
  return `${connect.label} is already connected, so your list shows its deadlines as they come up. Reply ${connect.word.toUpperCase()} again to connect a different account.`;
}

export function statusText(connect: Connect, working: boolean, recentLink: boolean): string {
  if (working) return `Yes, ${connect.label} is connected, so your list shows its deadlines as they come up.`;
  if (recentLink) return `Not yet. Open the link I sent and log in to ${connect.label}, or reply ${connect.word.toUpperCase()} for a new link.`;
  return `${connect.label} isn't connected right now. Reply ${connect.word.toUpperCase()} for a link to connect it.`;
}

// A text that asks about connecting: anything naming the input ("is my canvas working"), or, within an hour of a link,
// words about connecting ("did it connect", "did the link work"). The AI reads these as chit-chat.
const CONNECT_WORDS = /\b(connect\w*|link|work\w*|log ?in|logged|sign\w* in|done|finish\w*)\b/i;

export function asksAboutConnect(body: string, connect: Connect, recentLink: boolean): boolean {
  if (new RegExp(`\\b${connect.word}\\b`, "i").test(body)) return true;
  return recentLink && CONNECT_WORDS.test(body);
}

// 16 random bytes, URL-safe: 22 characters.
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;

// What the database keeps instead of the token itself.
export async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
