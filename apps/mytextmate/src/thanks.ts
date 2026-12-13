import { DEFAULT_TIME_ZONE } from "./core/defaults";
import { toLocal } from "./core/time";

// Referral slice 2 (decided 2026-11-09 and 2026-11-10; Octalysis: Humanity Hero, High Five): an inviter gets one
// thank-you when their friend really starts: connects Canvas, or texts their first thing to remember (Mr. Levine,
// 2026-11-10: the same weight as connecting Canvas, not just a tap on the link). No names, counts or prizes. Only 9 AM
// to 9 PM the inviter's time, like the Canvas follow-up, so a friend starting at 2 AM never wakes anyone: it waits for
// the morning. Not if the inviter opted out or their number is stopped. One per friend, since `thankedAt` is set once.
// A texted event counts from the friend's thread (`actions` stays after the event passes and the wording is cleared).

// One thank-you for everyone, however the friend started (Mr. Levine, 2026-11-10).
export const THANKS = "Your friend just started using MyTextMate. Thanks for helping them stay on top of what's coming up!";
const WINDOW = { from: "09:00", until: "21:00" };

// Run every minute: queues the thank-you for each friend who started. The every-minute retry of queued texts sends it.
export async function queueInviteThanks(db: D1Database, now: Date): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT * FROM (
        SELECT f.id AS friendId, i.id AS inviterId, COALESCE(i.timeZone, ?1) AS timeZone,
          EXISTS (SELECT 1 FROM connections AS c WHERE c.userId = f.id AND c.input = 'canvas' AND c.brokenAt IS NULL) AS canvas,
          EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = f.id AND m.direction = 'in' AND m.actions LIKE '%createEvent%') AS texted,
          f.createdAt
        FROM users AS f JOIN users AS i ON i.id = f.invitedBy
        WHERE f.thankedAt IS NULL
      ) WHERE canvas OR texted ORDER BY createdAt LIMIT 50`,
    )
    .bind(DEFAULT_TIME_ZONE)
    .all<{ friendId: string; inviterId: string; timeZone: string }>();

  for (const row of results) {
    const clock = toLocal(now, row.timeZone).toISOString().slice(11, 16);
    if (clock < WINDOW.from || clock >= WINDOW.until) continue;
    // Marked first, so two runs at once can't thank twice. A thank-you that can't go out (opted out, stopped) is still
    // marked, so it never goes out late.
    const marked = await db.prepare("UPDATE users SET thankedAt = ? WHERE id = ? AND thankedAt IS NULL").bind(now.toISOString(), row.friendId).run();
    if (!marked.meta.changes) continue;
    await db
      .prepare(
        `INSERT INTO messages (id, userId, direction, kind, channel, body, status, attempts, createdAt)
        SELECT ?1, ?2, 'out', 'thanks', 'Bandwidth', ?3, 'queued', 0, ?4
        WHERE EXISTS (SELECT 1 FROM users AS u WHERE u.id = ?2 AND u.optedOut = 0)
          AND EXISTS (SELECT 1 FROM contacts AS ct WHERE ct.userId = ?2 AND ct.output = 'Bandwidth' AND ct.stoppedAt IS NULL)`,
      )
      .bind(crypto.randomUUID(), row.inviterId, THANKS, now.toISOString())
      .run();
  }
}
