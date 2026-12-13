// Sends one hand-written text to a user, from the MyTextMate number. Writes to production.
//   npm run text -- 1234 "Sorry about that! ..."   (the last 4 digits of their number, then the text; more digits when
//   several numbers share the last 4)
// The text is saved in their thread as queued, so the Worker's every-minute retry sends it with its own Bandwidth
// login, and this script waits up to 3 minutes to show how it went. Only send what Mr. Levine approved word for word.

import { spawnSync } from "node:child_process";

const [last4, body] = process.argv.slice(2);
if (!/^\d{4,10}$/.test(last4 ?? "") || !body?.trim()) throw new Error('usage: npm run text -- 1234 "the text"');
// The retry sends the body as saved, without the plain-character pass replies get (see src/core/plainText.ts).
if (/[^\x20-\x7e\n]/.test(body)) throw new Error("use plain characters only: no curly quotes, dashes, emoji or accents");
// Windows can only start npx through a shell, where a double quote would end the SQL early.
if (process.platform === "win32" && body.includes('"')) throw new Error("on Windows, the text can't have double quotes");

// Same call as threads.mjs: on Windows, npx starts through a shell with the SQL quoted for cmd.
function sql(command) {
  const args = ["wrangler", "d1", "execute", "mytextmate", "--remote", "--json", "--command"];
  const options = { encoding: "utf8", maxBuffer: 50_000_000 };
  const result =
    process.platform === "win32"
      ? spawnSync(`npx ${args.join(" ")} "${command}"`, { ...options, shell: true })
      : spawnSync("npx", [...args, command], options);
  if (result.status !== 0) throw new Error(`wrangler failed: ${result.stderr || result.stdout}`);
  return JSON.parse(result.stdout)[0].results;
}
const quote = (text) => `'${text.replace(/'/g, "''")}'`;

const users = sql(
  `SELECT u.id, u.optedOut FROM users u JOIN contacts c ON c.userId = u.id AND c.output = 'Bandwidth' WHERE c.address LIKE '%${last4}'`,
);
if (users.length !== 1) throw new Error(`${users.length} users have a number ending ${last4}: need exactly 1`);
const [user] = users;
if (user.optedOut) throw new Error(`${last4} texted STOP: carriers forbid texting them until they text START`);

const id = crypto.randomUUID();
sql(
  `INSERT INTO messages (id, userId, direction, kind, channel, body, status, attempts) VALUES (${quote(id)}, ${quote(user.id)}, 'out', 'note', 'Bandwidth', ${quote(body)}, 'queued', 0)`,
);
console.log(`Queued for ${last4}. The every-minute job sends it...`);

for (let waited = 0; waited < 180; waited += 15) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  const [row] = sql(`SELECT status, error, sentAt FROM messages WHERE id = ${quote(id)}`);
  if (row.status !== "queued") {
    console.log(row.status === "sent" ? `Sent at ${row.sentAt}.` : `Not sent: ${row.status}, ${row.error}`);
    process.exit(row.status === "sent" ? 0 : 1);
  }
}
console.log("Still queued after 3 minutes: the retry keeps trying for 3 hours. Check it in `npm run threads -- 1`.");
