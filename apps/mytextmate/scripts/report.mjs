// Sends a paying school's weekly usage report now, to Mr. Levine (src/schoolReport.ts). Writes to production.
//   npm run report                          (our partner school)
//   npm run report -- fau.instructure.com   (another school in REPORTS)
// It leaves a request the Worker's every-minute job picks up, then waits up to 3 minutes to show how it went.

import { d1, quote } from "./d1.mjs";

const school = process.argv[2] ?? "school.instructure.com";
const since = new Date().toISOString();
d1(`INSERT OR IGNORE INTO reportLog (school, date) VALUES (${quote(school)}, 'now')`);
console.log(`Asked for ${school}'s report. The every-minute job sends it...`);

for (let waited = 0; waited < 180; waited += 15) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  const [row] = d1(`SELECT messageId, error FROM reportLog WHERE school = ${quote(school)} AND date LIKE '% by hand %' AND createdAt >= ${quote(since)} ORDER BY createdAt DESC LIMIT 1`);
  if (row?.messageId || row?.error) {
    console.log(row.messageId ? `Sent (message ${row.messageId}).` : `Not sent: ${row.error}`);
    process.exit(row.messageId ? 0 : 1);
  }
}
console.log("No answer after 3 minutes: check the Worker's logs for \"School report\".");
