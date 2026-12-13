// The scoop (re-engagement slice 2, Mr. Levine, 2026-11-14): the old apps are still in the stores and still take
// sign-ups, which land in legacy's Firestore, where nothing texts them anymore (122 of 127 outside our partner school since Aug 1 never
// got a text). Every 5 minutes the Worker counts legacy's accounts; when the count goes up, and once a day anyway, it
// reads them, brings in each new sign-up as a new user, and texts them the app welcome (wording approved by Mr. Levine,
// 2026-11-14). Their Canvas login is tested the way a pull refreshes it: a working one is saved and their lists start,
// a dead one is saved broken so "canvas" offers their school as one tap. Off until the Worker has LEGACY_FIREBASE_KEY.
// Since legacy's functions were removed (2026-11-13) the app makes no Firestore account, only a Firebase sign-in, so
// every 5 minutes the newest sign-ins are read too, and each new one gets the welcome that asks for CANVAS (slice 5).

import { encrypt } from "./core/crypto";
import { DEFAULT_SEND_TIME, DEFAULT_TIME_ZONE } from "./core/defaults";
import { connectWelcomeText } from "./core/format";
import { LINK_MS, newToken } from "./core/connect";
import { createLink, markConnectionBroken, saveConnection, setQuietKey } from "./core/store";
import { CANVAS_CLIENT_ID, RETURN, USER_AGENT, canvasConnect } from "./integrations/canvas/connect";
import { type AppSignUp, countSignUps, type FirebaseKey, googleToken, listSignInsAfter, listSignUpsAfter } from "./integrations/firebase/legacyApp";

// Slice 1's import (2026-11-14, 4:09 PM Eastern) brought in every account made before this; the scoop takes the rest.
export const SCOOP_AFTER = "2026-11-14T21:09:00Z";
const TALLY = "legacySignUps"; // legacy's account count when last read, in `tallies`
const SIGN_INS = "legacySignIns"; // when the newest Firebase sign-in brought in was made (ms), in `tallies`

export interface ScoopSecrets {
  firebaseKey?: string; // LEGACY_FIREBASE_KEY, the service account's JSON
  connectionsKey: string;
  canvasClientSecret: string;
}

export async function scoopAppSignUps(db: D1Database, secrets: ScoopSecrets, now: Date): Promise<void> {
  if (!secrets.firebaseKey || now.getUTCMinutes() % 5) return;
  const key = JSON.parse(secrets.firebaseKey) as FirebaseKey;
  const token = await googleToken(key, now);
  let scooped = 0;

  // Firestore accounts, which the app made until legacy's functions were removed (2026-11-13).
  const count = await countSignUps(key, token);
  const last = await tally(db, TALLY);
  // A deleted account and a new one can leave the count the same, so it's read in full once a day too (8:05 UTC).
  const daily = now.getUTCHours() === 8 && now.getUTCMinutes() === 5;
  if (last === null || count > last || daily) {
    for (const signUp of await listSignUpsAfter(key, token, SCOOP_AFTER)) if (await scoop(db, secrets, signUp, now)) scooped++;
    await saveTally(db, TALLY, count, now);
  } else if (count < last) await saveTally(db, TALLY, count, now);

  // Firebase sign-ins with no Firestore account (re-engagement slice 5): since 2026-11-13 an app sign-up makes only
  // this. One request, for those newer than the newest already seen; oldest first, and the newest saved only once all
  // were brought in, so a failed run tries them again (a number already here is left alone).
  const seen = await tally(db, SIGN_INS);
  const after = seen === null ? SCOOP_AFTER : new Date(Math.max(seen, Date.parse(SCOOP_AFTER))).toISOString();
  const signIns = (await listSignInsAfter(key, token, after)).reverse();
  for (const signIn of signIns) if (await scoop(db, secrets, signIn, now)) scooped++;
  if (signIns.length) await saveTally(db, SIGN_INS, Date.parse(signIns.at(-1)!.createTime), now);

  if (scooped) console.log(`Scooped ${scooped} old-app sign-up${scooped === 1 ? "" : "s"}`);
}

async function tally(db: D1Database, name: string): Promise<number | null> {
  const row = await db.prepare("SELECT value FROM tallies WHERE name = ?").bind(name).first<{ value: number }>();
  return row ? row.value : null;
}

async function saveTally(db: D1Database, name: string, value: number, now: Date) {
  await db
    .prepare("INSERT INTO tallies (name, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt")
    .bind(name, value, now.toISOString())
    .run();
}

// Brings in one sign-up, unless their number is already on MyTextMate, opted out (here or in legacy), or unusable.
// True when they were brought in and their welcome queued.
export async function scoop(db: D1Database, secrets: ScoopSecrets, signUp: AppSignUp, now: Date): Promise<boolean> {
  const phone = signUp.phone;
  if (!/^\+\d{11,14}$/.test(phone) || signUp.textsPaused) return false;
  const known = await db
    .prepare("SELECT EXISTS (SELECT 1 FROM contacts WHERE output = 'Bandwidth' AND address = ?1) OR EXISTS (SELECT 1 FROM optOuts WHERE output = 'Bandwidth' AND address = ?1) AS known")
    .bind(phone)
    .first<{ known: number }>();
  if (known?.known) return false;

  // A row holds only what they chose (decided 2026-10-30): the app asked for a list hour and a time zone.
  const hour = typeof signUp.runTime === "number" && signUp.runTime >= 0 && signUp.runTime <= 23 ? signUp.runTime : null;
  const sendTime = hour === null ? DEFAULT_SEND_TIME : `${String(hour).padStart(2, "0")}:00`;
  const timeZone = signUp.timeZone?.trim() || DEFAULT_TIME_ZONE;
  const id = crypto.randomUUID();
  try {
    await db.batch([
      db
        .prepare("INSERT INTO users (id, sendTime, timeZone, signedUpAt, source) VALUES (?, ?, ?, ?, 'app')")
        .bind(id, sendTime === DEFAULT_SEND_TIME ? null : sendTime, timeZone === DEFAULT_TIME_ZONE ? null : timeZone, signUp.createTime),
      db.prepare("INSERT INTO contacts (userId, output, address) VALUES (?, 'Bandwidth', ?)").bind(id, phone),
    ]);
  } catch {
    return false; // another run took them first
  }

  const host = signUp.canvasDomain?.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  let canvas: "connected" | "canvas" | "none" | "ask" = "none";
  if (host && (signUp.canvasRefreshToken || signUp.canvasToken)) {
    const login = await testLogin(host, signUp, secrets.canvasClientSecret);
    const refresh = signUp.canvasRefreshToken ? await encrypt(secrets.connectionsKey, signUp.canvasRefreshToken) : null;
    if (login) {
      await saveConnection(db, { userId: id, input: "canvas", domain: host, accountId: login.accountId, accessToken: await encrypt(secrets.connectionsKey, login.accessToken), refreshToken: refresh, expiresAt: login.expiresAt });
      canvas = "connected";
    } else {
      await saveConnection(db, { userId: id, input: "canvas", domain: host, accountId: null, accessToken: await encrypt(secrets.connectionsKey, signUp.canvasToken || "none"), refreshToken: refresh, expiresAt: null });
      await markConnectionBroken(db, id, "canvas", now);
      // Nothing to list until they connect: no "All clear" the next morning, as for a moved student with a dead login.
      await setQuietKey(db, id, "clear");
      canvas = "canvas";
    }
  }
  if (signUp.signInOnly) {
    // Never picked a school, so the welcome asks for CANVAS, and nothing to list means no "All clear" until they add something.
    await setQuietKey(db, id, "clear");
    canvas = "ask";
  }
  // The same welcome as anyone who texts us (Mr. Levine, 2026-11-19): their own Canvas link, or, when their Canvas already
  // works, "because your Canvas is connected". Queued, so the every-minute send takes it (it runs right after this) and
  // retries it like any text.
  let url: string | null = null;
  if (canvas !== "connected") {
    const token = newToken();
    await createLink(db, token, { userId: id, purpose: canvasConnect.word, expiresAt: new Date(now.getTime() + LINK_MS) });
    url = canvasConnect.url(token);
  }
  await db
    .prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, attempts, createdAt) VALUES (?, ?, 'out', 'welcome', 'Bandwidth', ?, 'queued', 0, ?)")
    .bind(crypto.randomUUID(), id, connectWelcomeText(sendTime, false, canvasConnect.label, url), now.toISOString())
    .run();
  return true;
}

// A login tested as a pull would use it: a refresh token refreshed, a pasted token (none) checked by a HEAD request's
// status alone, so no student data is read. Null when it doesn't work, or Canvas didn't answer.
async function testLogin(host: string, signUp: AppSignUp, clientSecret: string): Promise<{ accessToken: string; expiresAt: string | null; accountId: string | null } | null> {
  try {
    if (!signUp.canvasRefreshToken) {
      const response = await fetch(`https://${host}/api/v1/users/self`, { method: "HEAD", headers: { "User-Agent": USER_AGENT, authorization: `Bearer ${signUp.canvasToken}` }, signal: AbortSignal.timeout(15_000) });
      return response.ok ? { accessToken: signUp.canvasToken!, expiresAt: null, accountId: null } : null;
    }
    const response = await fetch(`https://${host}/login/oauth2/token`, {
      method: "POST",
      headers: { "User-Agent": USER_AGENT },
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: CANVAS_CLIENT_ID, client_secret: clientSecret, redirect_uri: RETURN, refresh_token: signUp.canvasRefreshToken }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const tokens = (await response.json()) as { access_token: string; expires_in?: number; user?: { id: number | string } };
    return {
      accessToken: tokens.access_token,
      expiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null,
      accountId: tokens.user?.id === undefined ? null : String(tokens.user.id),
    };
  } catch {
    return null;
  }
}
