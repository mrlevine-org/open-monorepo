// The Bedroom's painting (12th house, Mr. Levine, 2026-11-20): a word cloud of the last 30 days of texts in and out
// together, as framed pixel art on the wall, with no numbers. Read only when the Bedroom opens (/park/data?words=1).
//
// Texts out are what MyTextMate carries for people (lists, replies, reminders, habit texts); texts in are what they text
// us. Our fixed texts (invites, welcomes, notices, nudges) are left out, and so is every list's first line (its greeting
// and the name in it). Each side gets half the weight, since lists hold about 100 times more words than texts in.
// Names, phone numbers, emails and addresses are blanked first, a word must come from at least 3 different people (so
// nothing personal to one person shows), and blocked words never show.

import { partner } from "./partner";
import { isBlocked } from "./core/blocked";
import { blank } from "./parkHouses";

const MIN_PEOPLE = 3;
const WORDS = 40;

// Common English words, and the words of our own lists and replies, which would otherwise fill the painting.
const STOP = new Set(
  (
    "the and for you your with that this have from are was were will can not but all any our out just get got its it's " +
    "what when where who how why which there their they them then than too very also into onto about over under after before " +
    "again some more most much many such only own same other each both few off one two three four five six seven eight nine ten " +
    "here here's i'm i'll i've don't can't won't didn't doesn't isn't wasn't you're that's let's yes yeah okay please thanks thank " +
    "hey hello would could should shall may might must does did done doing has had having been being his her him she he we us me my mine " +
    "today tomorrow tonight yesterday next week weeks day days month months year years morning afternoon evening night noon " +
    "mon tue tues wed thu thur thurs fri sat sun monday tuesday wednesday thursday friday saturday sunday " +
    "jan feb mar apr jun jul aug sep sept oct nov dec january february march april june july august september october november december " +
    "good luck exam exams heads now until due list lists reply text texts send sent added updated deleted nice remind reminder " +
    "coming see them items item todo nothing clear later sorry already mytextmate canvas link connect connected settings " +
    "tip want know like new set every time times show hide hidden say says said call called let make made way well back still " +
    "need needs use using used put take see add change " +
    // Keywords people text us (one word each, so they'd fill the painting), and course-number noise.
    "stop start unstop help invite quit end crn webcam requires browser"
  ).split(/\s+/),
);

export interface Painting {
  words: [string, number][]; // the top words, each with its weight from 0 to 1 (largest 1), never a count
}

let cached: { at: number; painting: Painting } | null = null;

export async function wordPainting(db: D1Database, now: Date): Promise<Painting> {
  if (cached && now.getTime() - cached.at < 10 * 60_000) return cached.painting;
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const { results } = await db
    .prepare(
      `SELECT m.direction, m.kind, m.userId, m.body, u.name, u.legalName FROM messages AS m JOIN users AS u ON u.id = m.userId
        WHERE m.body IS NOT NULL AND m.createdAt >= ?
          AND ((m.direction = 'out' AND m.kind IN ('digest', 'reply', 'reminder', 'habit') AND (m.status IS NULL OR m.status = 'sent'))
            OR (m.direction = 'in' AND m.kind = 'text'))`,
    )
    .bind(since)
    .all<{ direction: string; kind: string; userId: string; body: string; name: string | null; legalName: string | null }>();

  const keyword = partner()?.keyword;
  const sides = { in: new Map<string, number>(), out: new Map<string, number>() };
  const totals = { in: 0, out: 0 };
  const people = new Map<string, Set<string>>();
  for (const row of results) {
    const side = row.direction === "in" ? "in" : "out";
    let body = row.body;
    if (row.kind === "digest") body = body.split("\n").slice(1).join("\n"); // the greeting line, with the name in it
    body = blank(body, [row.name, row.legalName].filter(Boolean) as string[]).replace(/\[\w+\]/g, " ").replace(/https?:\/\/\S+/g, " ");
    for (const raw of body.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? []) {
      const word = raw.replace(/'s$/, "");
      if (word.length < 3 || STOP.has(word) || STOP.has(raw) || word === keyword) continue;
      sides[side].set(word, (sides[side].get(word) ?? 0) + 1);
      totals[side]++;
      (people.get(word) ?? people.set(word, new Set()).get(word)!).add(row.userId);
    }
  }

  const score = new Map<string, number>();
  for (const side of ["in", "out"] as const) {
    if (!totals[side]) continue;
    for (const [word, n] of sides[side]) score.set(word, (score.get(word) ?? 0) + n / totals[side]);
  }
  const ranked = [...score]
    .filter(([word]) => (people.get(word)?.size ?? 0) >= MIN_PEOPLE && !isBlocked(word))
    .sort((a, b) => b[1] - a[1])
    .slice(0, WORDS);
  const top = ranked[0]?.[1] ?? 1;
  const painting = { words: ranked.map(([word, s]): [string, number] => [word, Math.round((s / top) * 1000) / 1000]) };
  cached = { at: now.getTime(), painting };
  return painting;
}
