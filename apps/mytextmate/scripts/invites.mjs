// How each win-back invite batch went, for /reflect (roadmap step 13, invite slice 3). Counts only, reads only.
//   node scripts/invites.mjs
// A batch is the invites queued on one day (UTC). For each: invited, sent, delivered and refused (Bandwidth's status
// for each invite), and what students did after it: replied at all, reconnected Canvas, texted an event, texted STOP.
// A STOP rate over 5% of delivered pauses the batches until a reflect changes the wording (Mr. Levine, 2026-11-03).

import { outboundSince } from "./bandwidth.mjs";
import { d1, quote } from "./d1.mjs";
import { partner } from "./partner.mjs";

const STOP_LIMIT = 0.05;

const batches = d1(`WITH invite AS (SELECT userId, createdAt, status, SUBSTR(createdAt, 1, 10) AS batch FROM messages WHERE kind = 'invite'),
  after AS (SELECT invite.*,
    EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = invite.userId AND m.direction = 'in' AND m.createdAt > invite.createdAt) AS replied,
    EXISTS (SELECT 1 FROM connections AS c WHERE c.userId = invite.userId AND c.input = 'canvas' AND c.brokenAt IS NULL AND c.connectedAt > invite.createdAt) AS reconnected,
    EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = invite.userId AND m.direction = 'in' AND m.createdAt > invite.createdAt AND m.actions LIKE '%createEvent%') AS events,
    EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = invite.userId AND m.direction = 'in' AND m.createdAt > invite.createdAt AND m.actions = 'stop') AS stopped
    FROM invite)
  SELECT batch, COUNT(*) AS invited, SUM(status = 'sent') AS sent, SUM(status IN ('failed', 'gaveUp')) AS notSent, SUM(status = 'queued') AS queued,
    SUM(replied) AS replied, SUM(reconnected) AS reconnected, SUM(events) AS textedEvents, SUM(stopped) AS stops
  FROM after GROUP BY batch ORDER BY batch`);
if (!batches.length) {
  console.log("No invites sent yet.");
  process.exit(0);
}

// Bandwidth's last word on each invite: DELIVERED, SENT (no final report yet), FAILED or UNDELIVERED.
const statusOf = new Map((await outboundSince(batches[0].batch)).map((message) => [message.messageId, message.messageStatus]));
const invites = d1("SELECT messageId, SUBSTR(createdAt, 1, 10) AS batch FROM messages WHERE kind = 'invite' AND messageId IS NOT NULL");

for (const batch of batches) {
  const statuses = invites.filter((invite) => invite.batch === batch.batch).map((invite) => statusOf.get(invite.messageId) ?? "not found");
  const count = (...wanted) => statuses.filter((status) => wanted.includes(status)).length;
  batch.delivered = count("DELIVERED");
  batch.refused = count("FAILED", "UNDELIVERED");
  batch.noReportYet = count("SENT", "not found");
  batch.stopRate = batch.delivered ? Math.round((1000 * batch.stops) / batch.delivered) / 10 + "%" : "n/a";
  batch.pause = batch.delivered > 0 && batch.stops / batch.delivered > STOP_LIMIT;
}
const [{ left }] = d1(`SELECT COUNT(*) AS left FROM users AS u
  JOIN connections AS c ON c.userId = u.id AND c.input = 'canvas' AND c.domain = ${quote(partner.domain)}
  JOIN contacts AS ct ON ct.userId = u.id AND ct.output = 'Bandwidth'
  WHERE u.optedOut = 0 AND u.quietKey IS NOT NULL AND ct.stoppedAt IS NULL
    AND NOT EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = u.id AND (m.kind = 'invite' OR m.direction = 'in'))`);

console.log(JSON.stringify({ batches, notYetInvited: left, pauseIfStopsOver: `${STOP_LIMIT * 100}% of delivered` }, null, 2));
