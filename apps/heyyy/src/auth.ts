// Email sign-in (#226, ADR 0017): a 6-digit code from an email, then a 30-day session cookie.
// Codes are stored only as keyed hashes, and sessions as SHA-256 hashes.

// The parts of D1 and the send_email binding heyyy uses.
export interface Database {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      run(): Promise<{ meta: { changes: number } }>;
    };
  };
}

export interface Mailer {
  send(message: {
    to: string;
    from: { email: string; name: string };
    replyTo?: { email: string; name?: string };
    subject: string;
    text: string;
    html: string;
  }): Promise<{ messageId: string }>;
}

export interface Owner {
  id: string;
  email: string;
}

export const SESSION_COOKIE = "heyyy_session";
const CODE_MINUTES = 15;
const MAX_TRIES_PER_CODE = 3;
const MAX_CODES_PER_HOUR = 6;
const HOUR_MS = 60 * 60 * 1000;
const KEEP_MS = 24 * HOUR_MS;
// The browser that asked for a code (#280): a random value only that browser holds, for as long as a code lasts.
export const SIGN_IN_COOKIE = "heyyy_signin";
const SESSION_DAYS = 30;
const RESEND_SECONDS = 60;
const FROM = { email: "signin@heyyy.website", name: "heyyy" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

export type SendResult = "sent" | "recent" | "limit";

// Emails a sign-in code (#226, ADR 0017) tied to this browser's sign-in cookie: at most one a minute and 6 an hour
// for an email. The checks and the insert are one statement, so a double-click sends one code (#280).
export async function sendSignInCode(db: Database, mailer: Mailer, key: string, email: string, browser: string, now = Date.now()): Promise<SendResult> {
  await db.prepare("DELETE FROM sign_in_codes WHERE created_at < ?").bind(now - KEEP_MS).run();
  const code = randomCode();
  const inserted = await db
    .prepare(
      `INSERT INTO sign_in_codes (email, code_hash, browser_hash, created_at, expires_at)
       SELECT ?, ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM sign_in_codes WHERE email = ? AND created_at > ?)
         AND (SELECT COUNT(*) FROM sign_in_codes WHERE email = ? AND created_at > ?) < ?`,
    )
    .bind(email, await codeHash(key, email, code), await sha256(browser), now, now + CODE_MINUTES * 60 * 1000, email, now - RESEND_SECONDS * 1000, email, now - HOUR_MS, MAX_CODES_PER_HOUR)
    .run();
  if (inserted.meta.changes !== 1) {
    const recent = await db.prepare("SELECT 1 FROM sign_in_codes WHERE email = ? AND created_at > ?").bind(email, now - RESEND_SECONDS * 1000).first();
    return recent ? "recent" : "limit";
  }

  await mailer.send({
    to: email,
    from: FROM,
    subject: `${code} is your heyyy sign-in code`,
    text: `Your heyyy sign-in code is:\n\n${code}\n\nType it on the heyyy page where you asked for it. It works once, for ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.\n`,
    html: `<p>Your heyyy sign-in code is:</p>
<p style="font-size:2rem;font-weight:700;letter-spacing:0.2em">${code}</p>
<p>Type it on the heyyy page where you asked for it. It works once, for ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.</p>`,
  });
  return "sent";
}

export type CodeResult = { ok: true; session: string } | { ok: false; reason: "format" | "wrong" | "expired" | "locked" | "none" };

// Checks a typed code against the newest code this browser asked for. A guess takes a try in the same statement that
// checks the limit, so guesses sent at once can't go past it (#280). Guesses from another browser never touch this
// code, so a stranger can't use up an owner's tries.
export async function redeemSignInCode(db: Database, key: string, email: string, browser: string | null, typed: string, now = Date.now()): Promise<CodeResult> {
  const code = typed.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: "format" };
  if (!browser) return { ok: false, reason: "none" };
  const latest = await db
    .prepare("SELECT id, code_hash, expires_at, used_at FROM sign_in_codes WHERE email = ? AND browser_hash = ? ORDER BY created_at DESC, id DESC LIMIT 1")
    .bind(email, await sha256(browser))
    .first<{ id: number; code_hash: string; expires_at: number; used_at: number | null }>();
  if (!latest) return { ok: false, reason: "none" };
  if (latest.used_at !== null || latest.expires_at <= now) return { ok: false, reason: "expired" };

  const taken = await db
    .prepare("UPDATE sign_in_codes SET tries = tries + 1 WHERE id = ? AND tries < ? AND used_at IS NULL AND expires_at > ?")
    .bind(latest.id, MAX_TRIES_PER_CODE, now)
    .run();
  if (taken.meta.changes !== 1) return { ok: false, reason: "locked" };
  if (!timingSafeEqual(await codeHash(key, email, code), latest.code_hash)) return { ok: false, reason: "wrong" };

  // Only one sign-in can win, even if two arrive at once.
  const claimed = await db.prepare("UPDATE sign_in_codes SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now, latest.id).run();
  if (claimed.meta.changes !== 1) return { ok: false, reason: "expired" };
  return { ok: true, session: await startSession(db, email, now) };
}

// Makes the owner on first sign-in, and returns a new session's cookie value.
async function startSession(db: Database, email: string, now: number): Promise<string> {
  await db.prepare("INSERT INTO owners (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING").bind(crypto.randomUUID(), email, now).run();
  const owner = await db.prepare("SELECT id FROM owners WHERE email = ?").bind(email).first<{ id: string }>();
  if (!owner) throw new Error("Owner missing after insert");
  const session = randomToken();
  await db
    .prepare("INSERT INTO sessions (id_hash, owner_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(session), owner.id, now, now + SESSION_DAYS * 24 * 60 * 60 * 1000)
    .run();
  return session;
}

export async function ownerFor(db: Database, request: Request, now = Date.now()): Promise<Owner | null> {
  const session = cookie(request, SESSION_COOKIE);
  if (!session) return null;
  return db
    .prepare("SELECT owners.id AS id, owners.email AS email FROM sessions JOIN owners ON owners.id = sessions.owner_id WHERE sessions.id_hash = ? AND sessions.expires_at > ?")
    .bind(await sha256(session), now)
    .first<Owner>();
}

export async function endSession(db: Database, request: Request): Promise<void> {
  const session = cookie(request, SESSION_COOKIE);
  if (session) await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256(session)).run();
}

export function sessionCookie(value: string): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 24 * 60 * 60}`;
}

export const clearSessionCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function cookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

// A uniform 6-digit code: values past the last whole million are drawn again, so no code is likelier than another.
function randomCode(): string {
  const limit = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;
  for (;;) {
    const [value] = crypto.getRandomValues(new Uint32Array(1));
    if (value < limit) return String(value % 1_000_000).padStart(6, "0");
  }
}

// An HMAC keyed by a Worker secret (#280): without the key, a leaked database can't test the million codes. The email
// goes in so the same code for two people hashes differently.
async function codeHash(key: string, email: string, code: string): Promise<string> {
  if (!key) throw new Error("SIGN_IN_KEY is not set");
  const hmac = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", hmac, new TextEncoder().encode(`${email}:${code}`));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function newBrowserToken(): string {
  return randomToken();
}

export function signInCookie(value: string): string {
  return `${SIGN_IN_COOKIE}=${value}; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=${CODE_MINUTES * 60}`;
}

export const clearSignInCookie = `${SIGN_IN_COOKIE}=; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
