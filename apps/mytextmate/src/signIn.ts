// Signing in to the app with a code by text (#1334): a number, then the 6 digits texted to it. The app keeps a token
// that stands for the person, and sends it with every request.
//   POST   /api/code     {phone}                  texts a code
//   POST   /api/session  {phone, code, timeZone}  a right code gives {token, isNew}; a number that isn't here yet joins
//   POST   /api/guest    {timeZone}               starts setup with no number yet: gives {token}
//   POST   /api/setup    {step}                   counts one more person at a setup screen, and not who
//   DELETE /api/session                           signs this phone out
//   POST   /api/phone    {phone, code}            moves the person signed in to a new number; for a guest it's their
//                                                 first, and gives {token} when that number has its own account already
// Codes work for 10 minutes, once, for 5 tries. The limits below keep a stranger from guessing one, flooding someone's
// phone, or running up our texting bill.

import { LINK_MS, newToken, SETTINGS_WORD, setupLink, TOKEN_PATTERN, type Unpaid } from "./core/connect";
import { connectWelcomeText, SET_UP_TEXT, setupWelcomeText } from "./core/format";
import type { Output } from "./core/output";
import * as store from "./core/store";
import { canvasConnect } from "./integrations/canvas/connect";

const CODE_MS = 10 * 60_000;
const TRIES = 5;
const PER_HOUR = 3; // codes to one number
const PER_DAY = 6;
const ALL_PER_HOUR = 500; // codes to every number together
const GUESTS_PER_HOUR = 500;
export const SESSION_MS = 90 * 86_400_000; // unused (Mr. Levine, 2026-12-30)

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

// Mr. Levine's words, 2026-12-30.
export const codeText = (code: string) => `Your MyTextMate code is ${code}. It works for 10 minutes. Don't share it with anyone.`;

export const SIGNED_OUT = [401, "Please sign in again."] as const;
export const LINK_ONLY = [403, "You're here from a texted link. For this, sign out, then sign in with your number."] as const;
const PROBLEMS = {
  request: [400, "Something was missing. Please try again."],
  phone: [400, "Please enter a valid phone number."],
  code: [400, "Invalid code. Please try again."],
  signedOut: SIGNED_OUT,
  linkOnly: LINK_ONLY,
  taken: [409, "That number already has its own MyTextMate. Sign out, then sign in with it."],
  many: [429, "That's a lot of codes. Please try again in an hour."],
  full: [429, "A lot of people are signing up right now. Please try again in an hour."],
  busy: [429, "That's a lot of tries. Please wait a minute, then try again."],
  notSent: [502, "The code didn't send. Please try again."],
} as const;

interface Deps {
  db: D1Database;
  output: Output;
  now: Date;
  allow: () => Promise<boolean>; // false when this internet address has asked too much this minute
  unpaid?: Unpaid | null;
  review?: Review | null;
}

// Apple's and Google's reviewers can't get a text, so one made-up number has a fixed code, which opens one demo account
// (#1392). Both are in the Worker secret STORE_REVIEW, as JSON (see .dev.vars.example). Nothing is ever texted to it.
export type Review = { phone: string; code: string };

export function reviewFrom(saved: string | undefined): Review | null {
  try {
    const { phone, code } = JSON.parse(saved || "{}") as Partial<Review>;
    // 555-0100 to 555-0199 are set aside for made-up numbers, so it's never a real person's.
    return /^[2-9]\d{2}55501\d{2}$/.test(phone ?? "") && /^\d{6}$/.test(code ?? "") ? { phone: phone!, code: code! } : null;
  } catch {
    return null;
  }
}

export async function signInApi(request: Request, deps: Deps): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  switch (`${request.method} ${pathname}`) {
    case "POST /api/code":
      return sendCode(await read(request), deps);
    case "POST /api/session":
      return signIn(await read(request), deps);
    case "POST /api/guest":
      return addGuest(await read(request), deps);
    case "POST /api/setup": {
      const step = Number((await read(request))?.step);
      if (!Number.isInteger(step) || step < 1 || step > store.SETUP_STEPS) return problem("request");
      await store.countSetup(deps.db, step, deps.now);
      return json({});
    }
    case "DELETE /api/session": {
      const token = tokenOf(request);
      if (token) await store.deleteSession(deps.db, token);
      return json({});
    }
    case "POST /api/phone":
      return changePhone(request, deps);
    default:
      return null;
  }
}

// The person a request's token stands for, or null: a session, or the settings link texted to them, while it works
// (#1337). Whoever holds a link may only be holding a forwarded text, so it can't move or delete the account.
export async function signedIn(request: Request, { db, now }: Pick<Deps, "db" | "now">): Promise<{ userId: string; byLink: boolean } | null> {
  const token = tokenOf(request);
  if (!token) return null;
  const userId = await store.useSession(db, token, now, new Date(now.getTime() - SESSION_MS));
  if (userId) return { userId, byLink: false };
  const link = await store.findLink(db, token, SETTINGS_WORD);
  if (!link || Date.parse(link.expiresAt) <= now.getTime()) return null;
  if (!link.usedAt) await store.useLink(db, token, now); // so /reflect can count who opened one
  return { userId: link.userId, byLink: true };
}

async function sendCode(body: Body | null, { db, output, now, allow, review }: Deps): Promise<Response> {
  if (!body) return problem("request");
  const address = addressOf(body.phone);
  if (!address) return problem("phone");
  if (!(await allow())) return problem("busy");
  // Someone who texted STOP, or whose number refuses texts, gets none. The answer is the same as for anyone, so it never
  // says who that is; the app tells everyone what to do when no code comes.
  const fixed = review?.phone === body.phone ? review?.code : undefined;
  if (fixed || (await store.canText(db, output.name, address))) {
    const code = fixed ?? String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const id = await store.addCode(db, { address, codeHash: await hash(address, code), now }, [
      { since: ago(HOUR), max: PER_HOUR, all: false },
      { since: ago(DAY), max: PER_DAY, all: false },
      { since: ago(HOUR), max: ALL_PER_HOUR, all: true },
    ]);
    if (!id) return problem("many");
    if (fixed) return json({});
    try {
      await output.send(address, codeText(code));
    } catch (error) {
      console.error(`Sign-in code not sent: ${error instanceof Error ? error.message : String(error)}`);
      await store.deleteCode(db, id);
      return problem("notSent");
    }
  }
  return json({});
}

async function signIn(body: Body | null, deps: Deps): Promise<Response> {
  const { db, now, allow } = deps;
  if (!body) return problem("request");
  if (!(await allow())) return problem("busy");
  const address = await rightCode(db, body, now);
  if (!address) return problem("code");
  return json(await enter(address, zoneOf(body.timeZone), deps));
}

// Signs a number in to its account, which joins first when it isn't here yet.
async function enter(address: string, timeZone: string | null, deps: Deps, guestId?: string): Promise<{ token: string; isNew: boolean }> {
  const { db, output, now, review } = deps;
  const { user, isNew } = await store.findOrCreateUser(db, output.name, address);
  const isReview = !!review && address === addressOf(review.phone);
  if (guestId) await store.keepSetup(db, guestId, user.id); // before the welcome, which goes by what's on their list
  if (isReview) await store.setPaused(db, user.id, now); // no welcome, list or reminder
  else if (isNew) await join(user, timeZone, !!guestId, deps);
  const token = newToken();
  await store.addSession(db, token, user.id, now);
  return { token, isNew };
}

// Someone setting up, who sees their own list before giving their number (ADR 0006).
async function addGuest(body: Body | null, { db, now, allow }: Deps): Promise<Response> {
  if (!body) return problem("request");
  if (!(await allow())) return problem("busy");
  const userId = await store.addGuest(db, zoneOf(body.timeZone), now, { since: new Date(now.getTime() - HOUR), max: GUESTS_PER_HOUR });
  if (!userId) return problem("full");
  const token = newToken();
  await store.addSession(db, token, userId, now);
  return json({ token });
}

// A guest's first number. What they set up is theirs. When that number has its own account, it moves there.
async function nameGuest(userId: string, address: string, deps: Deps): Promise<Response> {
  const { db, output } = deps;
  if (await store.nameGuest(db, userId, output.name, address)) {
    await join((await store.findUser(db, userId))!, null, true, deps);
    return json({});
  }
  const { token } = await enter(address, null, deps, userId);
  await store.deleteUser(db, userId);
  return json({ token });
}

// Someone new gets a welcome with STOP and HELP in it, sent by the every-minute job: the one for who has just set up,
// the one that links to setup, or the Canvas one while everyone is free. With nothing to list yet, their mornings stay
// quiet until there is.
async function join(user: store.User, timeZone: string | null, isSetUp: boolean, { db, output, now, unpaid }: Deps): Promise<void> {
  await store.setSource(db, user.id, "app");
  if (timeZone) await store.updateUser(db, user.id, { timeZone });
  if (await store.hasNothingToList(db, user.id)) await store.setQuietKey(db, user.id, "clear");
  const welcome = async () => {
    if (isSetUp) return SET_UP_TEXT;
    if (unpaid && (await unpaid.is(user))) return setupWelcomeText(await setupLink(db, unpaid, user.id, now));
    const token = newToken();
    await store.createLink(db, token, { userId: user.id, purpose: canvasConnect.word, expiresAt: new Date(now.getTime() + LINK_MS) });
    return connectWelcomeText(user.sendTime, false, canvasConnect.label, canvasConnect.url(token));
  };
  await store.queueWelcome(db, user.id, output.name, await welcome(), now);
}

async function changePhone(request: Request, deps: Deps): Promise<Response> {
  const { db, output, now, allow } = deps;
  const person = await signedIn(request, deps);
  if (!person) return problem("signedOut");
  if (person.byLink) return problem("linkOnly");
  const { userId } = person;
  const body = await read(request);
  if (!body) return problem("request");
  if (!(await allow())) return problem("busy");
  const address = await rightCode(db, body, now);
  if (!address) return problem("code");
  if (await store.isGuest(db, userId)) return nameGuest(userId, address, deps);
  if (!(await store.changeAddress(db, userId, output.name, address))) return problem("taken");
  await store.deleteOtherSessions(db, userId, tokenOf(request)!);
  return json({});
}

// The number, when the code is the last one texted to it and still good. Each try counts, right or wrong.
async function rightCode(db: D1Database, body: Body, now: Date): Promise<string | null> {
  const address = addressOf(body.phone);
  if (!address || typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) return null;
  const code = await store.tryCode(db, address, TRIES, new Date(now.getTime() - CODE_MS));
  if (!code || code.codeHash !== (await hash(address, body.code))) return null;
  return (await store.useCode(db, code.id, now)) ? address : null;
}

export type Body = Record<string, unknown>;

// JSON only: another website can't send it here without the browser asking first, and the answer is no.
export async function read(request: Request, max = 1000): Promise<Body | null> {
  if (!request.headers.get("Content-Type")?.startsWith("application/json") || Number(request.headers.get("Content-Length") ?? 0) > max) return null;
  try {
    const text = await request.text();
    if (text.length > max) return null; // one sent without its length
    const body: unknown = JSON.parse(text);
    return body && typeof body === "object" ? (body as Body) : null;
  } catch {
    return null;
  }
}

// Ten digits as we save them, "+15555550123", or null for what can't be a US or Canadian number.
function addressOf(phone: unknown): string | null {
  return typeof phone === "string" && /^[2-9]\d{2}[2-9]\d{6}$/.test(phone) && !phone.startsWith("900") ? `+1${phone}` : null;
}

function zoneOf(timeZone: unknown): string | null {
  if (typeof timeZone !== "string") return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

function tokenOf(request: Request): string | null {
  const token = request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  return token && TOKEN_PATTERN.test(token) ? token : null;
}

async function hash(address: string, code: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${address}:${code}`));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function json(body: object, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function problem(name: keyof typeof PROBLEMS): Response {
  const [status, words] = PROBLEMS[name];
  return json({ problem: words }, status);
}
