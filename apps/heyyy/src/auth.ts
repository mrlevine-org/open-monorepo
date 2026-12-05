// Email sign-in (#226, ADR 0017): a 6-digit code from an email, then a 30-day session cookie.
// Only SHA-256 hashes of codes and sessions are stored.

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
const MAX_TRIES_PER_CODE = 5;
const MAX_TRIES_PER_HOUR = 10;
const SESSION_DAYS = 30;
const RESEND_SECONDS = 60;
const FROM = { email: "signin@heyyy.website", name: "heyyy" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

// Emails a sign-in code (#226, ADR 0017), unless one went to this address in the last minute.
// Returns false when it didn't send; callers show the same page either way.
export async function sendSignInCode(db: Database, mailer: Mailer, email: string, now = Date.now()): Promise<boolean> {
  const recent = await db.prepare("SELECT 1 FROM sign_in_codes WHERE email = ? AND created_at > ?").bind(email, now - RESEND_SECONDS * 1000).first();
  if (recent) return false;

  const code = randomCode();
  await db
    .prepare("INSERT INTO sign_in_codes (email, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(email, await codeHash(email, code), now, now + CODE_MINUTES * 60 * 1000)
    .run();

  await mailer.send({
    to: email,
    from: FROM,
    subject: `${code} is your heyyy sign-in code`,
    text: `Your heyyy sign-in code is:\n\n${code}\n\nType it on the heyyy page where you asked for it. It works once, for ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.\n`,
    html: `<p>Your heyyy sign-in code is:</p>
<p style="font-size:2rem;font-weight:700;letter-spacing:0.2em">${code}</p>
<p>Type it on the heyyy page where you asked for it. It works once, for ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.</p>`,
  });
  return true;
}

export type CodeResult = { ok: true; session: string } | { ok: false; reason: "wrong" | "expired" | "locked" };

// Checks a typed code against the email's newest one, and starts a session when it matches. Every guess takes a try
// first, so even guesses sent at once can't go past the limits; the right code gives its try back.
export async function redeemSignInCode(db: Database, email: string, typed: string, now = Date.now()): Promise<CodeResult> {
  const lastHour = await db
    .prepare("SELECT COALESCE(SUM(tries), 0) AS tries FROM sign_in_codes WHERE email = ? AND created_at > ?")
    .bind(email, now - 60 * 60 * 1000)
    .first<{ tries: number }>();
  if ((lastHour?.tries ?? 0) >= MAX_TRIES_PER_HOUR) return { ok: false, reason: "locked" };

  const latest = await db
    .prepare("SELECT id, code_hash, tries, expires_at, used_at FROM sign_in_codes WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT 1")
    .bind(email)
    .first<{ id: number; code_hash: string; tries: number; expires_at: number; used_at: number | null }>();
  if (!latest || latest.used_at !== null || latest.expires_at <= now) return { ok: false, reason: "expired" };

  const taken = await db
    .prepare("UPDATE sign_in_codes SET tries = tries + 1 WHERE id = ? AND tries < ? AND used_at IS NULL")
    .bind(latest.id, MAX_TRIES_PER_CODE)
    .run();
  if (taken.meta.changes !== 1) return { ok: false, reason: "locked" };

  const code = typed.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code) || (await codeHash(email, code)) !== latest.code_hash) return { ok: false, reason: "wrong" };

  // Only one sign-in can win, even if two arrive at once.
  const claimed = await db.prepare("UPDATE sign_in_codes SET used_at = ?, tries = tries - 1 WHERE id = ? AND used_at IS NULL").bind(now, latest.id).run();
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

// The email goes in the hash so the same code for two people hashes differently.
function codeHash(email: string, code: string): Promise<string> {
  return sha256(`${email}:${code}`);
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
