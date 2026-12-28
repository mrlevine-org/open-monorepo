// The win-back invite to quiet partner-school students (roadmap step 13, invite slice 1). Writes to production unless --dry-run.
//   npm run invite -- 100 --dry-run   (who would get it, and how many are left; sends nothing)
//   npm run invite -- 100             (only with Mr. Levine's OK for that batch)
// Picks the next quiet partner-school students who haven't opted out, whose number isn't stopped, who never texted MyTextMate and
// were never invited, and saves the invite in each thread as queued (kind "invite"). The Worker's every-minute job sends
// up to 100 a minute, and this script waits up to 3 minutes to show how it went. Who was invited is read from those rows,
// so nobody gets two. Batches go about 100 at a time, and /reflect reads each before the next (decided 2026-10-30).

import { d1, quote } from "./d1.mjs";
import { partner } from "./partner.mjs";

// Mr. Levine's wording, word for word (2026-11-03, from batch 2): one goal, reconnecting Canvas, and it says a link is
// coming. Plain characters, 119 of them: one segment. Batch 1's said "Reply canvas to get your [school's] deadlines texted
// again, or text me anything to remember", which made replying sound like the whole job. The same as src/winback.ts,
// which sends the rest on its own since 2026-11-03.
const INVITE = `Hi from MyTextMate! Want your ${partner.name} deadlines texted again? Reply CANVAS for a link to reconnect. Reply STOP to opt out.`;
// The every-minute job sends at most this many queued texts a minute (store.listQueued).
const MAX_BATCH = 100;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const count = Number(args.find((arg) => /^\d+$/.test(arg)));
if (!count || count > MAX_BATCH) throw new Error(`usage: npm run invite -- <1 to ${MAX_BATCH}> [--dry-run]`);
if (/[^\x20-\x7e]/.test(INVITE) || INVITE.length > 160) throw new Error("the invite must be plain characters and one segment");

const eligible = `FROM users AS u
  JOIN connections AS c ON c.userId = u.id AND c.input = 'canvas' AND c.domain = ${quote(partner.domain)} AND c.brokenAt IS NOT NULL
  JOIN contacts AS ct ON ct.userId = u.id AND ct.output = 'Bandwidth'
  WHERE u.optedOut = 0 AND u.quietKey IS NOT NULL AND ct.stoppedAt IS NULL
    AND NOT EXISTS (SELECT 1 FROM messages AS m WHERE m.userId = u.id AND (m.kind = 'invite' OR m.direction = 'in'))`;
const [{ left }] = d1(`SELECT COUNT(*) AS left ${eligible}`);
const picked = d1(`SELECT u.id, SUBSTR(ct.address, -4) AS last4, c.brokenAt IS NOT NULL AS deadLogin ${eligible} ORDER BY u.id LIMIT ${count}`);
const [{ invited }] = d1("SELECT COUNT(DISTINCT userId) AS invited FROM messages WHERE kind = 'invite'");
console.log(`${invited} invited so far, ${left} left. This batch: ${picked.length} (${picked.filter((row) => row.deadLogin).length} with a dead Canvas login).`);

if (dryRun) {
  console.log(`Dry run: nothing saved or sent. The invite (${INVITE.length} characters):\n${INVITE}`);
  process.exit(0);
}
if (!picked.length) process.exit(0);

const ids = picked.map(() => crypto.randomUUID());
d1(
  `INSERT INTO messages (id, userId, direction, kind, channel, body, status, attempts) VALUES ${picked
    .map((row, i) => `(${quote(ids[i])}, ${quote(row.id)}, 'out', 'invite', 'Bandwidth', ${quote(INVITE)}, 'queued', 0)`)
    .join(", ")}`,
);
console.log(`Queued ${picked.length}. The every-minute job sends them...`);

const inList = ids.map(quote).join(", ");
for (let waited = 0; waited < 180; waited += 15) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  const rows = d1(`SELECT status, COUNT(*) AS n FROM messages WHERE id IN (${inList}) GROUP BY status`);
  const by = Object.fromEntries(rows.map((row) => [row.status, row.n]));
  if (!by.queued) {
    console.log(`Done: ${JSON.stringify(by)}. Delivery shows in /reflect (scripts/deliveries.mjs).`);
    process.exit(by.sent === picked.length ? 0 : 1);
  }
}
console.log("Some still queued after 3 minutes: the retry keeps trying for 3 hours. Check with npm run threads -- 1.");
