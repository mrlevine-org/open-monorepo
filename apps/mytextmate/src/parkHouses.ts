// The park's houses (Mr. Levine, 2026-11-18): one structure per astrological house, each answering its own question.
// This file reads what the newer houses show; the Post Office, Greenhouse and the 7th house's weeks are in parkData.ts.
//
//   5th, the gazebo: admiration, as paper notes (reactions, praise, thank-yous)
//   8th, the Mushroom Shed: what leaks (dead logins, people going quiet) and who comes back (reconnected, won back)
//   11th, the garden gate: invite chains, who invited whom, anonymous (shown once 10 friends have joined)
//   6th, the Clinic: one reply up close (replyDetail)
//
// Words may show, only to Mr. Levine behind Access (counts-only rolled back 2026-11-18), but phone numbers and emails
// never do: blank() takes them out of every word that leaves this file.

import { ACTIVE, DAY, MOVE, addDays, atPartner, etDate, etMidnight, type Side } from "./parkData";

const sideOf = (partner: number): Side => (partner ? "partner" : "others");
const both = <T>(make: () => T): Record<Side, T> => ({ all: make(), partner: make(), others: make() });

// Phone numbers, emails and street addresses out of any words shown (names stay inside a person's own words, 2026-11-18).
export function blank(text: string, names: string[] = []): string {
  let out = text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, "[number]")
    .replace(/\b\d{1,6}\s+(?:[A-Za-z0-9.]+\s+){0,3}(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|pl|place|pkwy|parkway|hwy|highway|cir|circle|ter|terrace)\b\.?/gi, "[address]");
  for (const name of names) {
    for (const part of name.split(/\s+/).filter((word) => word.length > 1)) {
      out = out.replace(new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), "[name]");
    }
  }
  return out;
}

export interface Houses {
  shedDays: Record<Side, Record<string, { lost: number; back: number }>>; // by Eastern date, merged into the days
  notes: { at: string; kind: "loved" | "feedback" | "thanks"; body: string; partner: boolean }[];
  chains: Record<Side, { friends: boolean[] }[]>; // each inviter, and whether each friend started
  seeds: Record<Side, number>; // people who asked for an invite whose friends haven't started
}

export async function houses(db: D1Database, now: Date): Promise<Houses> {
  const nowIso = now.toISOString();
  const today = etDate(nowIso);
  const first = addDays(today, -34);
  const start = etMidnight(first);
  const [lost, back, feedback, thanks, chains, seeds] = await db.batch([
    // A login lost: it worked here (pulled at least once), then Canvas refused it. The move's and the import's dead logins
    // never worked here, so they're the pool, not a loss.
    db.prepare(`SELECT c.brokenAt AS at, ${atPartner()} AS partner FROM connections AS c JOIN users AS u ON u.id = c.userId
      WHERE c.input = 'canvas' AND c.brokenAt >= ?1 AND c.lastPullAt IS NOT NULL`).bind(start),
    // Back: someone whose old login was dead (moved or imported) connected again.
    db.prepare(`SELECT c.connectedAt AS at, ${atPartner()} AS partner FROM connections AS c JOIN users AS u ON u.id = c.userId
      WHERE c.input = 'canvas' AND c.brokenAt IS NULL AND c.connectedAt >= ?1 AND (u.tipsHeld = 1 OR u.importedAt IS NOT NULL)
        AND c.connectedAt > COALESCE(u.importedAt, '${MOVE}')`).bind(start),
    db.prepare(`SELECT f.createdAt AS at, f.body, f.praise, ${atPartner()} AS partner, u.name, u.legalName FROM feedback AS f JOIN users AS u ON u.id = f.userId
      WHERE f.createdAt >= ?1 ORDER BY f.createdAt DESC LIMIT 80`).bind(new Date(now.getTime() - 90 * DAY).toISOString()),
    db.prepare(`SELECT m.createdAt AS at, m.body, ${atPartner()} AS partner, u.name, u.legalName FROM messages AS m JOIN users AS u ON u.id = m.userId
      WHERE m.direction = 'in' AND m.actions = 'chitChat' AND lower(m.body) LIKE '%thank%' AND m.createdAt >= ?1 ORDER BY m.createdAt DESC LIMIT 40`)
      .bind(new Date(now.getTime() - 30 * DAY).toISOString()),
    db.prepare(`SELECT i.id AS inviter, ${atPartner("i")} AS partner,
        EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = f.id AND (${ACTIVE})) AS started
      FROM users AS f JOIN users AS i ON i.id = f.invitedBy AND i.id != f.id`),
    db.prepare(`SELECT ${atPartner()} AS partner, count(DISTINCT m.userId) AS n FROM messages AS m JOIN users AS u ON u.id = m.userId
      WHERE m.direction = 'in' AND m.actions = 'invite' AND NOT EXISTS (SELECT 1 FROM users AS f WHERE f.invitedBy = u.id) GROUP BY partner`),
  ]);
  type R = Record<string, unknown>;
  const rows = (result: D1Result) => result.results as R[];

  // The Mushroom Shed.
  const shedDays = both<Record<string, { lost: number; back: number }>>(() => ({}));
  const mark = (at: string, partner: number, key: "lost" | "back") => {
    const date = etDate(at);
    for (const side of ["all", sideOf(partner)] as Side[]) (shedDays[side][date] ??= { lost: 0, back: 0 })[key]++;
  };
  for (const [list, key] of [[rows(lost), "lost"], [rows(back), "back"]] as const) for (const row of list) mark(row.at as string, row.partner as number, key);
  // The gazebo (5th, one focus, 2026-11-18): admiration only. Hearts, thank-yous, and written feedback the AI marked as
  // praise (praise.ts); feedback not marked yet waits.
  const REACTION = /^(Loved|Liked|Emphasized|Laughed at)\s/;
  const notes: Houses["notes"] = [];
  for (const row of rows(feedback)) {
    const body = String(row.body ?? "");
    if (row.praise !== 1) continue;
    const names = [row.name, row.legalName].filter(Boolean) as string[];
    notes.push(REACTION.test(body) ? { at: row.at as string, kind: "loved", body: body.split(/\s/)[0].toLowerCase(), partner: !!row.partner } : { at: row.at as string, kind: "feedback", body: blank(body, names).slice(0, 280), partner: !!row.partner });
  }
  for (const row of rows(thanks)) {
    if (!row.body) continue;
    notes.push({ at: row.at as string, kind: "thanks", body: blank(String(row.body), [row.name, row.legalName].filter(Boolean) as string[]).slice(0, 280), partner: !!row.partner });
  }
  notes.sort((a, b) => b.at.localeCompare(a.at));

  // The Friends' Plaza: each inviter (no names, no marks) and their friends.
  const chainBy = both<Map<string, boolean[]>>(() => new Map());
  for (const row of rows(chains)) {
    for (const side of ["all", sideOf(row.partner as number)] as Side[]) {
      const list = chainBy[side].get(row.inviter as string) ?? [];
      list.push(!!row.started);
      chainBy[side].set(row.inviter as string, list);
    }
  }
  const seedBy = both(() => 0);
  for (const row of rows(seeds)) { seedBy.all += row.n as number; seedBy[sideOf(row.partner as number)] += row.n as number; }

  return {
    shedDays,
    notes: notes.slice(0, 60),
    chains: { all: [...chainBy.all.values()].map((friends) => ({ friends })), partner: [...chainBy.partner.values()].map((friends) => ({ friends })), others: [...chainBy.others.values()].map((friends) => ({ friends })) },
    seeds: seedBy,
  };
}

// Click a walker (Mr. Levine, 2026-11-18): their last two days of texts, both ways, anonymous. A walker is known only by
// the day's mark (a hash of the date and their ID, never their number), so the mark is matched against everyone who
// texted in the last 30 hours, today's mark or yesterday's. Their own names, phone numbers, emails and addresses are
// blanked; texts older than 30 days have no wording left anyway.
export async function thread(db: D1Database, now: Date, mark: string): Promise<{ at: string; out: boolean; kind: string; body: string }[] | null> {
  if (!/^[0-9a-f]{12}$/.test(mark)) return null;
  const since = new Date(now.getTime() - 30 * 3_600_000).toISOString();
  const { results: people } = await db.prepare("SELECT DISTINCT userId FROM messages WHERE direction = 'in' AND createdAt >= ?").bind(since).all<{ userId: string }>();
  const salts = [etDate(now.toISOString()), addDays(etDate(now.toISOString()), -1)];
  let found: string | null = null;
  for (const { userId } of people) {
    for (const salt of salts) {
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${userId}`)));
      if ([...digest.slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("") === mark) found = userId;
    }
    if (found) break;
  }
  if (!found) return null;
  const user = await db.prepare("SELECT name, legalName FROM users WHERE id = ?").bind(found).first<{ name: string | null; legalName: string | null }>();
  const names = [user?.name, user?.legalName].filter(Boolean) as string[];
  const { results } = await db
    .prepare("SELECT createdAt, direction, kind, body FROM messages WHERE userId = ? AND createdAt >= ? AND body IS NOT NULL AND (status IS NULL OR status != 'queued') ORDER BY createdAt LIMIT 60")
    .bind(found, new Date(now.getTime() - 2 * DAY).toISOString())
    .all<{ createdAt: string; direction: string; kind: string; body: string }>();
  return results.map((row) => ({ at: row.createdAt, out: row.direction === "out", kind: row.kind, body: row.kind === "settings" ? settingsSummary(row.body) : blank(row.body, names).slice(0, 2100) })); // whole: a list is up to 1,500 characters, a text in up to 2,048 (it was cut at 700)
}

// A save on the settings page, in words (2026-11-20: it showed as the saved data itself). A name or greeting shows only
// that it changed, never the words.
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function settingsSummary(body: string): string {
  let saved: Record<string, unknown>;
  try { saved = JSON.parse(body); } catch { return "saved a setting"; }
  const parts: string[] = [];
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : one === "class" ? "classes" : `${one}s`}`;
  for (const [key, value] of Object.entries(saved)) {
    if (key === "hid" || key === "showed") {
      const lists = (value ?? {}) as Record<string, unknown[]>;
      for (const [kind, one] of [["classes", "class"], ["groups", "group"], ["types", "type"], ["items", "item"]] as const) {
        if (lists[kind]?.length) parts.push(`${key === "hid" ? "hid" : "showed"} ${count(lists[kind].length, one)}`);
      }
    } else if (key === "sendTime" && typeof value === "string") {
      const [h, m] = value.split(":").map(Number);
      parts.push(`list at ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`);
    } else if (key === "skipDays" && Array.isArray(value)) parts.push(value.length ? `skips ${value.map((d) => DAY_NAMES[d as number] ?? d).join(", ")}` : "every day");
    else if (key === "lookAheadDays") parts.push(`${value} days ahead`);
    else if (key === "maxItems") parts.push(value ? `${value} items a list` : "no item limit");
    else if (key === "name") parts.push("changed their name");
    else if (key === "greeting") parts.push("changed their greeting");
    else parts.push(key);
  }
  return parts.length ? parts.join(", ") : "saved settings";
}

// A reply clicked in the Clinic (one focus, 2026-11-18): what the AI read and what it did, blanked like a walker's
// conversation, with the reply and its timing in parts.
export async function replyDetail(db: D1Database, id: string) {
  if (!/^[\w-]{8,64}$/.test(id)) return null;
  const row = await db
    .prepare(`SELECT t.body, t.actions, t.aiMs, t.receivedAt, t.createdAt, r.body AS reply, r.sentAt, u.name, u.legalName
      FROM messages AS t JOIN users AS u ON u.id = t.userId LEFT JOIN messages AS r ON r.replyTo = t.id AND r.kind = 'reply' AND r.direction = 'out'
      WHERE t.id = ? AND t.direction = 'in' LIMIT 1`)
    .bind(id)
    .first<{ body: string | null; actions: string | null; aiMs: number | null; receivedAt: string | null; createdAt: string; reply: string | null; sentAt: string | null; name: string | null; legalName: string | null }>();
  if (!row) return null;
  const names = [row.name, row.legalName].filter(Boolean) as string[];
  const asked = Date.parse(row.receivedAt ?? row.createdAt);
  return {
    at: row.createdAt,
    text: row.body ? blank(row.body, names).slice(0, 500) : null, // cleared after 30 days
    actions: row.actions,
    reply: row.reply ? blank(row.reply, names).slice(0, 500) : null,
    hopMs: Date.parse(row.createdAt) - asked,
    aiMs: row.aiMs,
    waitMs: row.sentAt ? Date.parse(row.sentAt) - asked : null,
  };
}

// The Harbor (9th house): every Canvas school Wikidata could place, by whether we're there (students with a working
// login), the key is on (the inherited developer key, so students could connect), or it's off. Public data and counts only.
import { SCHOOL_PLACES as places } from "./data/schoolPlaces";
import { KNOWN_SCHOOLS } from "./integrations/canvas/connect";
// Each school's stage from the schools table comes first (paying, talking, lead: our partner school and the leads moved here from the
// 7th, one focus, 2026-11-18), then whether we have students there, the key is on, or it's off.
export type MapStatus = "paying" | "talking" | "lead" | "us" | "on" | "off";
export async function schoolMap(db: D1Database): Promise<{ made: string; total: number; land: string[]; schools: [string, number, number, string | null, MapStatus, number][] }> {
  const [connected, stages] = await db.batch([
    db.prepare("SELECT domain, count(*) AS n FROM connections WHERE input = 'canvas' AND brokenAt IS NULL GROUP BY domain"),
    db.prepare("SELECT domain, stage FROM schools WHERE domain IS NOT NULL"),
  ]);
  const users = new Map((connected.results as { domain: string; n: number }[]).map((row) => [row.domain, row.n]));
  const stage = new Map((stages.results as { domain: string; stage: MapStatus }[]).map((row) => [row.domain, row.stage]));
  const data = places;
  return {
    made: data.made,
    total: data.total,
    land: data.land,
    schools: data.schools.map(([name, domain, lat, lon, wiki]) => [name, lat, lon, wiki, stage.get(domain) ?? (users.get(domain) ? "us" : KNOWN_SCHOOLS[domain] ? "on" : "off"), users.get(domain) ?? 0]),
  };
}
