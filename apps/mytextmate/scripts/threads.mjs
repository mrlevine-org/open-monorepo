// Recent conversations with MyTextMate, one thread per user, most recently active first. Reads production.
//   npm run threads            the last 7 days
//   npm run threads -- 3       the last 3 days
//   npm run threads -- 3 full  without shortening long texts
// Prints users' texts to the terminal only: never save its output in the repo (it will be open source).

import { spawnSync } from "node:child_process";

const days = Number(process.argv[2] ?? 7);
if (!(days > 0)) throw new Error("usage: npm run threads -- [days] [full]");
const full = process.argv[3] === "full";
const span = `${days} day${days === 1 ? "" : "s"}`;
const since = new Date(Date.now() - days * 86_400_000).toISOString();

const sql = `SELECT m.userId, substr(c.address, -4) AS phone, m.createdAt, m.direction, m.kind, m.status, m.body
  FROM messages m LEFT JOIN contacts c ON c.userId = m.userId
  WHERE m.createdAt >= '${since}' ORDER BY m.createdAt`.replace(/\s+/g, " ");
// Windows can only start npx through a shell, so there it runs as one command line, the SQL (no double quotes in it)
// quoted for cmd.
const args = ["wrangler", "d1", "execute", "mytextmate", "--remote", "--json", "--command"];
const options = { encoding: "utf8", maxBuffer: 50_000_000 };
const result =
  process.platform === "win32"
    ? spawnSync(`npx ${args.join(" ")} "${sql}"`, { ...options, shell: true })
    : spawnSync("npx", [...args, sql], options);
if (result.status !== 0) throw new Error(`wrangler failed: ${result.stderr || result.stdout}`);
const rows = JSON.parse(result.stdout)[0].results;

// The welcome before 2026-11-19, and the Canvas-first one since.
const WELCOME = /^Hi! I'm MyTextMate\. (Text me what you need to remember .*? every day at [\d:]+ [AP]M\.|Want your Canvas deadlines texted to you each morning\? .*?\("dentist tues 3pm"\)\.)(\n\n)?/;
const when = (iso) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
    .format(new Date(iso))
    .replace(/,/g, "");

// One line per text: who, then the wording (the welcome shortened, line breaks as " / ").
function line(row) {
  const who = row.direction === "in" ? "them" : row.kind;
  let body = row.body == null ? "(wording not saved)" : row.body.replace(WELCOME, "(welcome) ").replace(/\n+/g, " / ").trim();
  if (!full && body.length > 160) body = `${body.slice(0, 159)}…`;
  const status = row.direction === "out" && row.status !== "sent" ? ` [${row.status}]` : "";
  return `  ${when(row.createdAt).padEnd(19)} ${who.padEnd(8)} ${body}${status}`;
}

const threads = new Map();
for (const row of rows) {
  const thread = threads.get(row.userId) ?? { phone: row.phone ?? "????", rows: [], lastText: null };
  thread.rows.push(row);
  if (row.direction === "in") thread.lastText = row.createdAt;
  threads.set(row.userId, thread);
}

// Users who texted most recently come first; users who only got texts come last.
const sorted = [...threads.values()].sort((a, b) => (b.lastText ?? "").localeCompare(a.lastText ?? ""));
console.log(`Last ${span}: ${sorted.length} threads, ${rows.filter((row) => row.direction === "in").length} texts in\n`);
for (const thread of sorted) {
  console.log(`…${thread.phone} · ${thread.lastText ? `last text ${when(thread.lastText)}` : `no texts in ${span}`}`);
  for (const row of thread.rows) console.log(line(row));
  console.log();
}
