import { localToUtc, toLocal } from "./core/time";
import { partner } from "./partner";

// The win-back invite to quiet partner-school students, sent on its own (roadmap step 13, decided 2026-11-03): one a minute, 10 AM
// to 8 PM Eastern, every day, until everyone is invited (Mr. Levine, 2026-11-04: as soon as possible). Spread out, so
// carriers see steady traffic rather than a burst. Batch 1 went by hand (npm run invite), with the first wording.
// It stops on its own on signs carriers are filtering the shared number, since it also sends our partner school's daily lists: 3 carrier
// blocks of any text since the invites began (spam, blocked or volume codes), or over 20% of invites refused for any
// reason, once 40 have gone out. STOPs don't stop it (Mr. Levine, 2026-11-04: they signed up, and STOP is how someone who
// doesn't need it leaves); /reflect reports them. Both counts only grow, so it stays stopped until the code changes. To
// stop it by hand, set INVITES_PER_DAY to 0 and deploy.

const INVITES_PER_DAY = 600;
// Mr. Levine's wording, word for word: one goal, reconnecting Canvas. The same as scripts/invite.mjs.
const inviteText = (school: string) =>
  `Hi from MyTextMate! Want your ${school} deadlines texted again? Reply CANVAS for a link to reconnect. Reply STOP to opt out.`;
const TIME_ZONE = "America/New_York";
const WINDOW = { from: "10:00", until: "20:00" };
const EVERY_MS = 60_000;
// Invites with this wording, sent on their own from this moment; batch 1 (the first wording) came before.
const SINCE = "2026-11-03T20:00:00.000Z";
const JUDGE_AFTER = 40;
const REFUSED_LIMIT = 0.2;
const BLOCKS_LIMIT = 3;
// Bandwidth's codes for a carrier filtering or blocking our number, from its messaging error list (2026-11-04): spam,
// a shortened link, a blocked sender, volume, our number blacklisted, and toll-free verification. Opt-outs (4475,
// 4775) and bad numbers aren't blocks.
export const BLOCK_CODES = ["4470", "4481", "4770", "4771", "4772", "4780", "4781", "4785", "4795"];

// Run every minute: queues the next invite when it's time. The every-minute retry of queued texts sends it.
export async function sendWinbackInvite(db: D1Database, now: Date): Promise<void> {
  const school = partner();
  if (INVITES_PER_DAY <= 0 || !school) return;
  const local = toLocal(now, TIME_ZONE).toISOString();
  const clock = local.slice(11, 16);
  if (clock < WINDOW.from || clock >= WINDOW.until) return;
  const today = localToUtc(`${local.slice(0, 10)}T00:00`, TIME_ZONE).toISOString();

  const stats = await db
    .prepare(
      `SELECT COUNT(*) AS sent, MAX(m.createdAt) AS last, SUM(m.createdAt >= ?) AS today, SUM(m.deliveryError IS NOT NULL) AS refused,
        (SELECT COUNT(*) FROM messages AS b WHERE b.direction = 'out' AND b.createdAt >= ? AND SUBSTR(b.deliveryError, 1, 4) IN (${BLOCK_CODES.map(() => "?").join(", ")})) AS blocks
      FROM messages AS m WHERE m.kind = 'invite' AND m.createdAt >= ? AND m.status <> 'queued'`,
    )
    .bind(today, SINCE, ...BLOCK_CODES, SINCE)
    .first<{ sent: number; last: string | null; today: number | null; refused: number | null; blocks: number | null }>();
  const sent = stats?.sent ?? 0;
  const blocks = stats?.blocks ?? 0;
  if (blocks >= BLOCKS_LIMIT || (sent >= JUDGE_AFTER && (stats?.refused ?? 0) > REFUSED_LIMIT * sent)) {
    console.warn(`Win-back invites stopped: ${blocks} carrier blocks, ${stats?.refused} invites refused of ${sent} sent`);
    return;
  }
  if ((stats?.today ?? 0) >= INVITES_PER_DAY) return;
  if (stats?.last && now.getTime() - new Date(stats.last).getTime() < EVERY_MS - 5_000) return;
  // One still waiting to be sent counts as the last one, so a slow send never stacks up a second.
  if (await db.prepare("SELECT 1 FROM messages WHERE kind = 'invite' AND status = 'queued' LIMIT 1").first()) return;

  // Picked and saved in one statement, so two runs at once can't invite the same student. The same rule as
  // scripts/invite.mjs: quiet, Canvas login dead, not opted out, number not stopped, never texted us, never invited. A
  // working login only has nothing to list yet, and its lists start on their own (decided 2026-11-04).
  await db
    .prepare(
      `INSERT INTO messages (id, userId, direction, kind, channel, body, status, attempts, createdAt)
      SELECT ?, u.id, 'out', 'invite', 'Bandwidth', ?, 'queued', 0, ? FROM users AS u
        JOIN connections AS c ON c.userId = u.id AND c.input = 'canvas' AND c.domain = ? AND c.brokenAt IS NOT NULL
        JOIN contacts AS ct ON ct.userId = u.id AND ct.output = 'Bandwidth'
        WHERE u.optedOut = 0 AND u.quietKey IS NOT NULL AND ct.stoppedAt IS NULL
          AND NOT EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = u.id AND (m.kind = 'invite' OR m.direction = 'in'))
        ORDER BY u.id LIMIT 1`,
    )
    .bind(crypto.randomUUID(), inviteText(school.name), now.toISOString(), school.domain)
    .run();
}
