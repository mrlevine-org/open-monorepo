// Canvas: one of a person's sources (GLOSSARY.md: Source). Copied from the old app's src/integrations/canvas/ for the new
// `sources` table. Off until cutover (ADR 0003): only one Worker ever calls Canvas, since a token refresh cancels the
// other Worker's token, so the new Worker gets CANVAS_CLIENT_SECRET and CONNECTIONS_KEY only after the old one stops.
import { decrypt, encrypt } from "./crypto.ts";
import type { Db } from "./list.ts";

// MyTextMate's Canvas developer key. Public: it's in every Canvas login link. Its secret is a Worker secret.
export const CANVAS_CLIENT_ID = "170000000002366";
// Where Canvas sends a student back after they log in, which Canvas also requires on a refresh.
export const RETURN = "https://app.mytextmate.com";
export const USER_AGENT = "MyTextMate (https://app.mytextmate.com)";

export const KIND = "canvas";
// A token this close to expiring is refreshed first, so it can't run out mid-pull.
const REFRESH_EARLY_MS = 60_000;
export const TIMEOUT_MS = 10_000;

// A class and a group at Canvas, saved on the source by each pull (`sources.courses`, `sources.groups`).
export interface Course {
  id: number;
  code: string;
  name: string;
  label?: string; // shown on lists when the school has a short form (see labels.ts)
}
export interface Group {
  id: number;
  name: string;
}
// A class as lists and replies show it: the school's short form when it has one ("MAC 1105"), or the full code.
export const classLabel = (course: Course) => course.label ?? course.code;

export interface CanvasSecrets {
  clientSecret: string;
  connectionsKey: string;
}

// A person's Canvas row in `sources`: what the pull needs.
export interface CanvasSource {
  personId: string;
  domain: string;
  accessToken: string; // encrypted
  refreshToken: string | null; // encrypted
  expiresAt: string | null;
  brokenAt: string | null;
}

export async function findCanvas(db: Db, personId: string): Promise<CanvasSource | undefined> {
  const [row] = await db.all<CanvasSource>(
    "SELECT personId, domain, accessToken, refreshToken, expiresAt, brokenAt FROM sources WHERE personId = ? AND kind = ?",
    personId,
    KIND,
  );
  return row;
}

// Sent once, when a connection stops working (the old app's Canvas slice 6). "Reply canvas" instead of a link, since
// links last an hour and this often comes with the morning list (decided 2026-10-29). Sent by the sending code.
export const RECONNECT_TEXT = `Canvas stopped connecting to MyTextMate, so new assignments won't show up. Reply CANVAS to reconnect.`;

// Marks a person's Canvas broken, once: true only the first time, so the reconnect text goes once.
export async function markBroken(db: Db, personId: string, at: Date): Promise<boolean> {
  const rows = await db.all("UPDATE sources SET brokenAt = ? WHERE personId = ? AND kind = ? AND brokenAt IS NULL RETURNING personId", at.toISOString(), personId, KIND);
  return rows.length === 1;
}

// Canvas refused our login: the student removed MyTextMate in Canvas, or the school turned the key off or rotated it.
// Only the student can fix it, by connecting again. An outage or timeout is a plain Error, tried again next pull.
export class ConnectionBroken extends Error {}

// The saved access token, or a fresh one from the refresh token when it's about to run out (Canvas's last an hour).
// A refresh cancels the token it replaces (Canvas's regenerate_access_token), so the new one is saved at once.
export async function accessToken(db: Db, source: CanvasSource, { clientSecret, connectionsKey }: CanvasSecrets, now: Date, fetcher: typeof fetch = fetch): Promise<string> {
  const expiresAt = source.expiresAt ? new Date(source.expiresAt).getTime() : Infinity;
  if (expiresAt - REFRESH_EARLY_MS > now.getTime()) return decrypt(connectionsKey, source.accessToken);
  if (!source.refreshToken) throw new Error("Canvas token expired, and there's no refresh token");

  const response = await fetcher(`https://${source.domain}/login/oauth2/token`, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: CANVAS_CLIENT_ID,
      client_secret: clientSecret,
      redirect_uri: RETURN, // required for a refresh too (Canvas's OAuth2 docs)
      refresh_token: await decrypt(connectionsKey, source.refreshToken),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // Checked against Canvas's source (lib/canvas/oauth/request_error.rb, 2026-10-29): a revoked or unknown refresh token
  // is 400 "invalid_grant", and a deleted or rotated key is 401 "invalid_client". Its other 400s ("invalid_request")
  // mean our request was wrong: a bug of ours, not the student's, so it must never text every student to reconnect.
  if (!response.ok) {
    const body = (await response.text()).slice(0, 200);
    const message = `Canvas token refresh: ${response.status} ${body}`;
    const refused = response.status === 401 || (response.status === 400 && /"error"\s*:\s*"invalid_grant"/.test(body));
    throw refused ? new ConnectionBroken(message) : new Error(message);
  }
  const { access_token, expires_in } = (await response.json()) as { access_token: string; expires_in?: number };
  const newExpiresAt = expires_in ? new Date(now.getTime() + expires_in * 1000).toISOString() : null;
  await db.all(
    "UPDATE sources SET accessToken = ?, expiresAt = ? WHERE personId = ? AND kind = ?",
    await encrypt(connectionsKey, access_token),
    newExpiresAt,
    source.personId,
    KIND,
  );
  return access_token;
}
