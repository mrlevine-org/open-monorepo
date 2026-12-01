// Email sign-in (issue #64, ADR 0002): a one-time link, then a 30-day session cookie.
// Only SHA-256 hashes of links and sessions are stored, so a leaked database can't sign anyone in.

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
const LINK_MINUTES = 15;
const SESSION_DAYS = 30;
const RESEND_SECONDS = 60;
const FROM = { email: "signin@heyyy.website", name: "heyyy" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

// Emails a sign-in link, unless one went to this address in the last minute.
// Returns false when it didn't send; callers show the same page either way, so no one can probe for accounts.
export async function sendSignInLink(db: Database, mailer: Mailer, email: string, origin: string, now = Date.now()): Promise<boolean> {
  const recent = await db
    .prepare("SELECT 1 FROM sign_in_links WHERE email = ? AND created_at > ?")
    .bind(email, now - RESEND_SECONDS * 1000)
    .first();
  if (recent) return false;

  const token = randomToken();
  await db
    .prepare("INSERT INTO sign_in_links (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), email, now, now + LINK_MINUTES * 60 * 1000)
    .run();

  const link = `${origin}/auth/email/verify?token=${token}`;
  await mailer.send({
    to: email,
    from: FROM,
    subject: "Your heyyy sign-in link",
    text: `Sign in to heyyy:\n\n${link}\n\nThe link works once, for ${LINK_MINUTES} minutes. If you didn't ask for it, you can ignore this email.\n`,
    html: `<p>Sign in to heyyy:</p>
<p><a href="${link}">Sign in to heyyy</a></p>
<p>The link works once, for ${LINK_MINUTES} minutes. If you didn't ask for it, you can ignore this email.</p>`,
  });
  return true;
}

// Uses up a sign-in link and starts a session. Returns the session cookie value, or null if the link is unknown, used or expired.
export async function redeemSignInLink(db: Database, token: string, now = Date.now()): Promise<string | null> {
  const hash = await sha256(token);
  const link = await db
    .prepare("SELECT email FROM sign_in_links WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?")
    .bind(hash, now)
    .first<{ email: string }>();
  if (!link) return null;

  // Only one redeem can win, even if two arrive at once.
  const claimed = await db.prepare("UPDATE sign_in_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL").bind(now, hash).run();
  if (claimed.meta.changes !== 1) return null;

  await db.prepare("INSERT INTO owners (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING").bind(crypto.randomUUID(), link.email, now).run();
  const owner = await db.prepare("SELECT id FROM owners WHERE email = ?").bind(link.email).first<{ id: string }>();
  if (!owner) return null;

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

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
