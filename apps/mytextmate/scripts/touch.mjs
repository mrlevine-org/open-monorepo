// The War Room's sales force (Mr. Levine, 2026-11-21): Claude logs each touch to a school once Mr. Levine has sent it,
// and lists the follow-ups that are due. Three touches per school, one key contact, on day 0, 4 and 11, then on to the
// next school. Writes to production's D1.
//   npm run touch -- due                                  follow-ups due today or overdue, and schools still open
//   npm run touch -- log <id> [--name "School"] [--domain x.instructure.com] [--contact "Name, role"] [--kind call] [--at ISO]
// A school not yet in `schools` is added as a lead with --name (and --domain when known). Each log sets the row's last
// touch and, until the 3rd, its next step and date.

import { d1, quote } from "./d1.mjs";

const DAYS = [0, 4, 11]; // touch 1, 2 and 3, days after the first
const DAY = 86400000;
const [command, id, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};

if (command === "log" && id) {
  const at = new Date(flag("at") ?? Date.now()).toISOString();
  const kind = flag("kind") ?? "email";
  const [school] = d1(`SELECT id FROM schools WHERE id = ${quote(id)}`);
  if (!school) {
    const name = flag("name");
    if (!name) throw new Error(`No school "${id}" yet: add --name "Its full name" (and --domain when known).`);
    const domain = flag("domain");
    d1(`INSERT INTO schools (id, name, domain, stage) VALUES (${quote(id)}, ${quote(name)}, ${domain ? quote(domain) : "NULL"}, 'lead')`);
  }
  const done = d1(`SELECT touch, at FROM salesTouches WHERE schoolId = ${quote(id)} ORDER BY touch`);
  if (done.length >= 3) throw new Error(`${id} already has its 3 touches.`);
  const touch = done.length + 1;
  const first = done[0]?.at ?? at;
  const contact = flag("contact") ?? null;
  d1(`INSERT INTO salesTouches (schoolId, touch, kind, contact, at) VALUES (${quote(id)}, ${touch}, ${quote(kind)}, ${contact ? quote(contact) : "NULL"}, ${quote(at)})`);
  const next = touch < 3 ? new Date(Date.parse(first) + DAYS[touch] * DAY).toISOString() : null;
  d1(
    `UPDATE schools SET lastTouchAt = ${quote(at)}, nextStep = ${next ? quote(`touch ${touch + 1}`) : "NULL"}, nextStepAt = ${next ? quote(next) : "NULL"}` +
      (contact ? `, budgetOwner = COALESCE(budgetOwner, ${quote(contact)})` : "") +
      ` WHERE id = ${quote(id)}`,
  );
  console.log(`Logged touch ${touch} of 3 to ${id} (${kind}).` + (next ? ` Touch ${touch + 1} due ${next.slice(0, 10)}.` : " Done with this school."));
} else if (command === "due") {
  const rows = d1(`SELECT id, name, budgetOwner, nextStep, nextStepAt FROM schools WHERE nextStepAt IS NOT NULL ORDER BY nextStepAt`);
  const now = new Date().toISOString();
  const due = rows.filter((row) => row.nextStepAt <= now);
  console.log(due.length ? "Due now:" : "Nothing due now.");
  for (const row of due) console.log(`  ${row.id}: ${row.nextStep} to ${row.budgetOwner ?? "its contact"} (${row.name}), due ${row.nextStepAt.slice(0, 10)}`);
  const later = rows.filter((row) => row.nextStepAt > now);
  if (later.length) console.log("Coming up:");
  for (const row of later) console.log(`  ${row.id}: ${row.nextStep}, ${row.nextStepAt.slice(0, 10)}`);
} else {
  console.log('Use: npm run touch -- due   or   npm run touch -- log <id> [--name "School"] [--domain x] [--contact "Name, role"] [--kind email|call|meeting] [--at ISO]');
}
