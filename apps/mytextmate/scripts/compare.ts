// Compares the texts the new code would send with the ones the old Worker sent (#19 slice 3, #331). On this PC only:
// the output holds people's texts, so it stays on screen, never in the repo or an issue.
//
//   1. A fill, made right before the window starts (see scripts/fill.ts): ~/secrets/mytextmate-new.sql
//   2. After the window, the old Worker's texts in it, read-only (in the old repo):
//      npx wrangler d1 execute mytextmate --remote --json --command "SELECT userId AS personId, direction,
//        kind, createdAt AS at, body, status FROM messages WHERE createdAt >= '<from>' AND createdAt < '<to>'"
//        > ~/secrets/mytextmate-old-texts.json
//   3. node scripts/compare.ts ~/secrets/mytextmate-new.sql <from> <to> ~/secrets/mytextmate-old-texts.json
//
// People with Canvas are left out until the new Worker pulls it (#330).
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { compareTexts, type Sent, workOutWindow } from "../src/compare.ts";

const [fillPath, fromText, toText, oldPath] = process.argv.slice(2);
if (!fillPath || !fromText || !toText || !oldPath) {
  console.error("Usage: node scripts/compare.ts <fill .sql> <from ISO> <to ISO> <old texts .json>");
  process.exit(1);
}
const from = new Date(fromText);
const to = new Date(toText);

const sqlite = new DatabaseSync(":memory:");
sqlite.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
sqlite.exec(readFileSync(fillPath, "utf8"));
const db = { all: async <T>(sql: string, ...params: (string | number)[]) => sqlite.prepare(sql).all(...params) as T[] };
const canvas = new Set((await db.all<{ personId: string }>("SELECT DISTINCT personId FROM sources")).map((row) => row.personId));

interface OldRow {
  personId: string;
  direction: string;
  kind: string;
  at: string;
  body: string | null;
  status: string | null;
}
const rows: OldRow[] = JSON.parse(readFileSync(oldPath, "utf8"))[0].results;
const inWindow = (row: OldRow) => row.at >= from.toISOString() && row.at < to.toISOString() && !canvas.has(row.personId);
// What the old Worker sent: lists (called digests there), reminders and habits, not the late ones it skipped.
const oldTexts: Sent[] = rows
  .filter((row) => inWindow(row) && row.direction === "out" && ["digest", "reminder", "habit"].includes(row.kind) && row.status !== "skipped")
  .map((row) => ({ personId: row.personId, kind: row.kind === "digest" ? "list" : (row.kind as Sent["kind"]), at: row.at, body: row.body ?? "" }));
// Who texted in during the window, and when: their items may have changed since the fill, so a difference after that
// may be the copy, not the code.
const textedIn = new Map<string, string>();
for (const row of rows) if (inWindow(row) && row.direction === "in" && (!textedIn.has(row.personId) || row.at < textedIn.get(row.personId)!)) textedIn.set(row.personId, row.at);
const changed = (text: Sent) => (textedIn.get(text.personId) ?? "~") < text.at;

const newTexts = await workOutWindow(db, from, to, canvas);
const result = compareTexts(newTexts, oldTexts);

const show = (label: string, text: Sent) => `  ${label} ${text.kind} ${text.at} ${text.personId}${changed(text) ? " (texted in since the copy)" : ""}\n    ${text.body.replaceAll("\n", "\n    ")}`;
console.log(`From ${from.toISOString()} to ${to.toISOString()}, people without Canvas:`);
console.log(`  old Worker sent ${oldTexts.length}, new code would send ${newTexts.length}`);
console.log(`  same ${result.same}, different ${result.different.length}, only old ${result.onlyOld.length}, only new ${result.onlyNew.length}`);
const changes = [...result.different.map((pair) => pair.old), ...result.onlyOld, ...result.onlyNew].filter(changed).length;
console.log(`  of the differences, ${changes} come after the person texted in (the copy may be out of date)\n`);
for (const pair of result.different) console.log(`${show("OLD", pair.old)}\n${show("NEW", pair.new)}\n`);
for (const text of result.onlyOld) console.log(`${show("ONLY OLD", text)}\n`);
for (const text of result.onlyNew) console.log(`${show("ONLY NEW", text)}\n`);
