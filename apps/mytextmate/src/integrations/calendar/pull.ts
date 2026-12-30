// Calendar links (#1336): a calendar's .ics address adds what's on it to the list, so a student whose school hasn't
// turned on MyTextMate's Canvas key can use Canvas's own calendar link. Pulled before each list, like Canvas.
// A link is as private as a password: it's encrypted, never logged, and never sent back to the app.

import { isBlocked } from "../../core/blocked";
import { decrypt, encrypt } from "../../core/crypto";
import { type Pull, PullFailed } from "../../core/digest";
import type { Output } from "../../core/output";
import { textUser } from "../../core/send";
import * as store from "../../core/store";
import { readCalendar } from "./ics";

export const INPUT = "calendar";
const MAX_BYTES = 5_000_000;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;

// Not a calendar we can read. `gone` won't work until the person changes it; anything else may at the next pull.
export class BadLink extends Error {
  readonly gone: boolean;
  constructor(message: string, gone = false) {
    super(message);
    this.gone = gone;
  }
}

// Sent once, when a link stops working (Mr. Levine, 2026-12-30).
const brokenText = (name: string) => `Your calendar "${name}" stopped connecting to MyTextMate, so new events won't show up. Text SETTINGS to add its link again.`;

// `outputs` maps an output name to the output that sends through it, for that text.
export function calendarPull(connectionsKey: string, outputs: Record<string, Output>): Pull {
  return async (db, userId, now) => {
    const user = await store.findUser(db, userId);
    if (!user) return;
    let failed = false;
    for (const calendar of await store.listCalendars(db, userId)) {
      if (calendar.brokenAt) continue;
      try {
        await sync(db, user, calendar.id, new URL(await decrypt(connectionsKey, calendar.url)), now);
      } catch (error) {
        console.warn(`Calendar ${calendar.id} not read: ${error instanceof Error ? error.message : "error"}`);
        if (!(error instanceof BadLink && error.gone)) failed = true;
        else if (await store.markCalendarBroken(db, calendar.id, now)) await textUser(db, outputs, { userId, kind: "notice", body: brokenText(isBlocked(calendar.name) ? calendar.site : calendar.name) });
      }
    }
    if (failed) throw new PullFailed("Your calendar", "a calendar didn't answer");
  };
}

// Reads a new link once before saving it, so a wrong one is caught while they're looking. Throws BadLink.
export async function addCalendar(db: D1Database, user: store.User, connectionsKey: string, { id, name, link, max }: { id: string; name: string; link: string; max: number }, now: Date): Promise<boolean> {
  const url = safeUrl(link);
  if (!url) throw new BadLink("not an address we read");
  const calendar = parse(await fetchCalendar(url), user, now);
  const site = url.hostname.replace(/^www\./, "");
  if (!(await store.saveCalendar(db, { id, userId: user.id, name: name || calendar.name || site, url: await encrypt(connectionsKey, url.href), site }, max))) return false;
  await saveItems(db, user, id, calendar.items, now);
  return true;
}

async function sync(db: D1Database, user: store.User, id: string, url: URL, now: Date): Promise<void> {
  await saveItems(db, user, id, parse(await fetchCalendar(url), user, now).items, now);
}

function parse(text: string, user: store.User, now: Date): ReturnType<typeof readCalendar> {
  try {
    return readCalendar(text, user.timeZone, now);
  } catch {
    throw new BadLink("not a calendar"); // never the parser's words: they quote the file
  }
}

async function saveItems(db: D1Database, user: store.User, id: string, items: ReturnType<typeof readCalendar>["items"], now: Date): Promise<void> {
  const pulled = await Promise.all(
    items.map(async ({ key, ...item }) => {
      const externalId = `ics:${id}:${await shortHash(key)}`;
      return { ...item, externalId, done: false, hidden: !!user.muted.events?.includes(externalId) };
    }),
  );
  const unique = [...new Map(pulled.map((item) => [item.externalId, item])).values()];
  await store.syncPulledEvents(db, user.id, INPUT, unique, { from: now, complete: true, within: `ics:${id}:` });
}

async function shortHash(key: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return [...bytes.slice(0, 10)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// An address on the open internet, always over https, or null. Never a number, a name inside a private network, or us.
export function safeUrl(link: string): URL | null {
  const text = link.trim().replace(/^(webcals?|http):\/\//i, "https://");
  if (text.length > 2000 || !URL.canParse(text)) return null;
  const url = new URL(text);
  const host = url.hostname.replace(/\.$/, "");
  const labels = host.split(".");
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  if (labels.length < 2 || !/^([a-z]{2,}|xn--[a-z0-9-]+)$/.test(labels.at(-1)!) || ["local", "localhost", "internal", "lan", "home", "corp", "test", "arpa", "onion"].includes(labels.at(-1)!)) return null;
  if (["mytextmate.com", "mrlevine.com", "mrlevine.org", "heyyy.website"].includes(labels.slice(-2).join("."))) return null;
  return url;
}

async function fetchCalendar(first: URL): Promise<string> {
  let url = first;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(url.href, { redirect: "manual", headers: { Accept: "text/calendar", "User-Agent": "MyTextMate" }, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {
      throw new Error("no answer"); // never the error's words: they can hold the link
    });
    const next = response.status >= 300 && response.status < 400 ? response.headers.get("Location") : null;
    if (next) {
      await response.body?.cancel();
      const safe = URL.canParse(next, url.href) ? safeUrl(new URL(next, url.href).href) : null; // each stop is checked like the first
      if (!safe) throw new BadLink("leads somewhere we don't read");
      url = safe;
      continue;
    }
    if ([401, 404, 410].includes(response.status)) throw new BadLink(`answered ${response.status}`, true);
    if (!response.ok || !response.body) throw new Error(`answered ${response.status}`);
    return readBody(response.body);
  }
  throw new BadLink("goes around in circles");
}

async function readBody(body: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BYTES) throw new BadLink("too big");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
