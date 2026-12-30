import type { Unpaid } from "../../core/connect";
import { DEFAULT_TIME_ZONE } from "../../core/defaults";
import { findUser, GUEST } from "../../core/store";
import { toLocal } from "../../core/time";

// One follow-up text for a Canvas login that didn't finish (decided 2026-11-04, after 17 of 39 students picked our partner school and
// never came back from its login; 4 asked for a new link on their own). An hour after a link whose school was picked, if
// Canvas never sent the student back, they get one text. Not if they've connected since, asked for a newer link (that one
// gets its own), texted anything since (the reply already answered them), opted out, or their number is stopped. Only
// 9 AM to 9 PM their time, and not for a link over a day old, when Canvas's return stops being honored. Not when the
// school they picked hasn't turned the key on (a lead was saved, and they saw that page): a new link can't help
// (reflect 2026-11-16, after 3 of 3 follow-ups that day went to NSU and GateWay pickers).

// Mr. Levine's wording, word for word.
// The link still works for about 19 more hours when this goes out (Mr. Levine, 2026-11-19: it said "for a new link").
export const NUDGE = "Didn't finish connecting Canvas? The link I sent still works, or reply CANVAS for a new one.";
const AFTER_MS = 60 * 60_000;
const UNTIL_MS = 24 * 60 * 60_000;
const WINDOW = { from: "09:00", until: "21:00" };

// Run every minute: queues the follow-up for each link that's due. The every-minute retry of queued texts sends it.
// Only links still due are read, oldest first, so the 50 a minute are never used up by ones already followed up,
// connected or answered (2026-11-20: 114 in the window after our partner school's announcement, the same first 50 read every minute,
// 8 sent by 9 AM).
// Someone still setting up, or who hasn't subscribed, gets none, as with every text (#1368).
export async function queueCanvasNudges(db: D1Database, now: Date, unpaid?: Unpaid | null): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT l.userId, l.createdAt, COALESCE(u.timeZone, ?1) AS timeZone FROM links AS l JOIN users AS u ON u.id = l.userId
      WHERE l.purpose = 'canvas' AND l.domain IS NOT NULL AND l.usedAt IS NULL AND l.createdAt <= ?2 AND l.createdAt > ?3 AND u.optedOut = 0 AND u.source IS NOT '${GUEST}'
        AND NOT EXISTS (SELECT 1 FROM leads AS d WHERE d.userId = l.userId AND d.domain = l.domain)
        AND NOT EXISTS (SELECT 1 FROM connections AS c WHERE c.userId = l.userId AND c.input = 'canvas' AND c.brokenAt IS NULL)
        AND NOT EXISTS (SELECT 1 FROM links AS n WHERE n.userId = l.userId AND n.purpose = 'canvas' AND n.createdAt > l.createdAt)
        AND NOT EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = l.userId AND m.createdAt > l.createdAt AND (m.kind = 'nudge' OR m.direction = 'in'))
      ORDER BY l.createdAt
      LIMIT 50`,
    )
    .bind(DEFAULT_TIME_ZONE, new Date(now.getTime() - AFTER_MS).toISOString(), new Date(now.getTime() - UNTIL_MS).toISOString())
    .all<{ userId: string; createdAt: string; timeZone: string }>();

  for (const link of results) {
    const clock = toLocal(now, link.timeZone).toISOString().slice(11, 16);
    if (clock < WINDOW.from || clock >= WINDOW.until) continue;
    const user = unpaid && (await findUser(db, link.userId));
    if (user && (await unpaid.is(user))) continue;
    // Checked and saved in one statement, so two runs at once can't text the same student twice.
    await db
      .prepare(
        `INSERT INTO messages (id, userId, direction, kind, channel, body, status, attempts, createdAt)
        SELECT ?1, ?2, 'out', 'nudge', 'Bandwidth', ?3, 'queued', 0, ?4
        WHERE EXISTS (SELECT 1 FROM contacts AS ct WHERE ct.userId = ?2 AND ct.output = 'Bandwidth' AND ct.stoppedAt IS NULL)
          AND NOT EXISTS (SELECT 1 FROM connections AS c WHERE c.userId = ?2 AND c.input = 'canvas' AND c.brokenAt IS NULL)
          AND NOT EXISTS (SELECT 1 FROM links AS l WHERE l.userId = ?2 AND l.purpose = 'canvas' AND l.createdAt > ?5)
          AND NOT EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = ?2 AND m.createdAt > ?5 AND (m.kind = 'nudge' OR m.direction = 'in'))`,
      )
      .bind(crypto.randomUUID(), link.userId, NUDGE, now.toISOString(), link.createdAt)
      .run();
  }
}
