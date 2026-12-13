// Checks paying schools' weekly usage reports (src/schoolReport.ts): who's in it, each status, the CSV, the end dates,
// and that it goes out once on Friday from 6 AM Eastern, again after a failure, and by hand. No network.
//   npm run test:report

import { REPORTS, sendDueReports } from "../../src/schoolReport.ts";
import { fakeD1 } from "../digest/fakeD1.ts";

type Sent = { to: unknown; bcc: unknown; subject: string; text: string; attachments: { filename: string; content: Uint8Array }[] };
function fakeEmail(failures = 0) {
  const sent: Sent[] = [];
  const email = {
    async send(message: Sent) {
      if (failures-- > 0) throw Object.assign(new Error("try later"), { code: "E_RATE_LIMIT_EXCEEDED" });
      sent.push(message);
      return { messageId: `m${sent.length}` };
    },
  } as unknown as SendEmail;
  return { email, sent };
}

const SIGNATURE = { name: "Pat Doe", title: "Founder", phone: "(555) 010-0000", email: "pat@example.com", website: "www.example.com" };
// Fri Nov 13 2026, 6:00 AM Eastern (11:00 UTC).
const FRIDAY_6AM = new Date("2026-11-13T11:00:00Z");

function seeded() {
  const fake = fakeD1();
  const user = (id: string, fields: Record<string, unknown>, connection?: { domain?: string; brokenAt?: string }) => {
    const row = { id, createdAt: "2026-11-02T14:18:46Z", ...fields };
    fake.sqlite.prepare(`INSERT INTO users (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...(Object.values(row) as never[]));
    if (connection) {
      fake.sqlite
        .prepare("INSERT INTO connections (userId, input, domain, accessToken, brokenAt) VALUES (?, 'canvas', ?, 'x', ?)")
        .run(id, connection.domain ?? "school.instructure.com", connection.brokenAt ?? null);
    }
  };
  user("active", { legalName: "Ana Lopez", schoolEmail: "alopez@example.edu", signedUpAt: "2023-08-21T15:00:00Z" }, {});
  user("broken", { legalName: "Ben Ng", schoolEmail: "bng@example.edu", signedUpAt: "2023-01-10T15:00:00Z", inactiveSince: "2026-05-01T12:00:00Z", quietKey: "clear" }, { brokenAt: "2026-11-02T14:18:46Z" });
  user("stopped", { legalName: "Cy, Jr.", schoolEmail: "cy@example.edu", optedOut: 1 }, {});
  user("back", { legalName: "Di Park", schoolEmail: "dpark@example.edu", inactiveSince: "2026-04-01T12:00:00Z" }, {});
  user("fau", { legalName: "Not SCHOOL" }, { domain: "fau.instructure.com" });
  user("tester", { name: "Sam" });
  user("empty", { legalName: "Eve Ruiz", schoolEmail: "eruiz@example.edu", quietKey: "clear" }, {});
  user("refused", { legalName: "Fay Wu", schoolEmail: "fwu@example.edu" }, {});
  fake.sqlite.prepare("INSERT INTO contacts (userId, output, address, stoppedAt) VALUES ('refused', 'Bandwidth', '+15550000001', '2026-11-03T09:00:00Z')").run();
  // This week: 2 lists sent (1 with an exam heads-up), 1 a week ago; a deadline ahead for a receiving student, one done.
  const text = (id: string, userId: string, body: string, createdAt: string) =>
    fake.sqlite.prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, actions, createdAt) VALUES (?, ?, 'out', 'digest', 'Bandwidth', ?, 'sent', 'items', ?)").run(id, userId, body, createdAt);
  text("m1", "active", "Hi Ana, here's your next 7 days:\n\nExam in 3 days: MAC 1105.\n\n...", "2026-11-12T10:00:00Z");
  text("m2", "back", "Hi Di, here's your next 7 days:\n\n...", "2026-11-12T10:00:00Z");
  text("m3", "active", "Hi Ana, here's your next 7 days:\n\nGood luck on MAC 1105 today!", "2026-11-05T10:00:00Z");
  text("m4", "stopped", "Hi Cy, here's your next 7 days:", "2026-11-09T10:00:00Z");
  user("invited", { legalName: "Gil Fox", optedOut: 1 }, { brokenAt: "2026-11-02T14:18:46Z" });
  const stop = (id: string, userId: string, createdAt: string) =>
    fake.sqlite.prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, actions, createdAt) VALUES (?, ?, 'in', 'text', 'Bandwidth', 'STOP', 'stop', ?)").run(id, userId, createdAt);
  stop("s1", "stopped", "2026-11-10T15:00:00Z");
  stop("s2", "invited", "2026-11-10T16:00:00Z");
  const event = (id: string, userId: string, dateTime: string, done = 0) =>
    fake.sqlite.prepare("INSERT INTO events (id, userId, title, dateTime, input, done) VALUES (?, ?, 'Essay', ?, 'canvas', ?)").run(id, userId, dateTime, done);
  event("e1", "active", "2026-11-15T03:59:00Z");
  event("e2", "active", "2026-11-16T03:59:00Z", 1);
  event("e3", "broken", "2026-11-15T03:59:00Z");
  return fake;
}

// Reports to schools are off until Mr. Levine starts them (2026-11-09); most cases test them on.
const emailing = (on: boolean) => REPORTS.forEach((report) => (report.emailing = on));

const cases: { name: string; run: () => Promise<string | undefined> }[] = [
  {
    name: "only students using it count; the change since last week, the week's totals, and opt-outs from students who had a list",
    async run() {
      emailing(true);
      const fake = seeded();
      const { email, sent } = fakeEmail();
      await sendDueReports(fake.db, email, SIGNATURE, FRIDAY_6AM);
      if (sent.length !== 1) return `sent ${sent.length}`;
      const [message] = sent;
      const csv = new TextDecoder().decode(message.attachments[0].content).split("\r\n");
      const expected = [
        "Name,Email,Start Date,End Date,Status",
        "Ana Lopez,alopez@example.edu,8/21/2023,,Receiving texts",
        "Di Park,dpark@example.edu,11/2/2026,,Receiving texts",
        "Eve Ruiz,eruiz@example.edu,11/2/2026,,\"Connected, nothing due right now\"",
      ];
      const ends = fake.sqlite.prepare("SELECT id, inactiveSince FROM users WHERE id IN ('stopped', 'back') ORDER BY id").all() as { id: string; inactiveSince: string | null }[];
      const saved = fake.sqlite.prepare("SELECT users, receiving, stoppedThisWeek, reconnect, optedOut, emailed FROM reportLog WHERE date = '2026-11-13'").get();
      const lines = [
        "MyTextMate at SCHOOL Data Report 11-13-2026",
        "Good Morning,",
        // The most students active right now at the end of any day this week (Mr. Levine, 2026-11-20): Ana and Cy on Nov 9,
        // then Cy's STOP ends his stretch and Di is back, so 2, never 3 at once. Legacy's Nov 6 count was a different measure.
        "2 students got their deadlines by text this week.",
        "3 students use MyTextMate at SCHOOL:",
        "- 2 (67%) Receiving texts",
        "- 1 (33%) Connected, nothing due right now",
        "- 3 daily lists texted",
        "- 1 with an exam heads-up",
        "- 1 Canvas deadlines coming up in the next 7 days",
        "- 1 student opted out (33.3% of users)",
        "Pat Doe | Founder",
      ];
      const problems = [
        JSON.stringify(csv) === JSON.stringify(expected) ? "" : `csv ${JSON.stringify(csv)}`,
        message.attachments[0].filename === "mytextmate-school-data-2026-11-13.csv" ? "" : message.attachments[0].filename,
        message.to === "charlie@mytextmate.com" && message.bcc === "charlie@mytextmate.com" ? "" : "recipients",
        lines.every((line) => message.text.includes(line)) && message.subject === lines[0] ? "" : message.text,
        ["reconnect", "Opted out", "can't get texts", "Starting with this report", "anything you'd like"].some((word) => message.text.includes(word)) ? "old accounts shown" : "",
        JSON.stringify(saved) === JSON.stringify({ users: 3, receiving: 2, stoppedThisWeek: 1, reconnect: 1, optedOut: 2, emailed: 1 }) ? "" : `saved ${JSON.stringify(saved)}`,
        // The new inactive one is dated by this report, and the one back on the list loses its old end date.
        ends[0].inactiveSince === null && ends[1].inactiveSince === FRIDAY_6AM.toISOString() ? "" : `ends ${JSON.stringify(ends)}`,
      ].filter(Boolean);
      return problems.length ? problems.join("; ") : undefined;
    },
  },
  {
    name: "while emails are off, Fridays save the counts, and the first email compares with the last Friday",
    async run() {
      emailing(false);
      const fake = seeded();
      const { email, sent } = fakeEmail();
      await sendDueReports(fake.db, email, SIGNATURE, FRIDAY_6AM);
      const quiet = sent.length;
      emailing(true);
      fake.sqlite.prepare("INSERT INTO users (id, legalName) VALUES ('new', 'Hal Ito')").run();
      fake.sqlite.prepare("INSERT INTO connections (userId, input, domain, accessToken) VALUES ('new', 'canvas', 'school.instructure.com', 'x')").run();
      // Di gets an empty list the afternoon of Nov 13, which doesn't end her active stretch, since she connected Canvas
      // and got a list this contract term (2026-11-22); her STOP the next day does: she still counts in the week to
      // Nov 20's peak (active at its start), not in the week to Nov 27's.
      fake.sqlite.prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, actions, createdAt) VALUES ('e', 'back', 'out', 'digest', 'Bandwidth', 'All clear', 'sent', 'empty', '2026-11-13T17:00:00Z')").run();
      fake.sqlite.prepare("INSERT INTO messages (id, userId, direction, kind, channel, body, status, actions, createdAt) VALUES ('s', 'back', 'in', 'text', 'Bandwidth', 'STOP', 'received', 'stop', '2026-11-14T17:00:00Z')").run();
      await sendDueReports(fake.db, email, SIGNATURE, new Date("2026-11-20T11:00:00Z"));
      await sendDueReports(fake.db, email, SIGNATURE, new Date("2026-11-27T11:00:00Z"));
      const [firstEmail, secondEmail] = sent;
      const ok =
        quiet === 0 &&
        sent.length === 2 &&
        firstEmail.text.includes("2 students got their deadlines by text this week, the same as Nov 13.") &&
        secondEmail.text.includes("1 students got their deadlines by text this week, down 1 since Nov 20.");
      return ok ? undefined : `quiet ${quiet}, sent ${sent.length}: ${sent.map((each) => each.text.split("\n")[6]).join(" | ")}`;
    },
  },
  {
    name: "it goes Fridays from 6 AM Eastern, once, and a failed send is tried again the next hour",
    async run() {
      emailing(true);
      const fake = seeded();
      const { email, sent } = fakeEmail(1);
      await sendDueReports(fake.db, email, SIGNATURE, new Date("2026-11-12T11:00:00Z")); // Thursday 6 AM
      await sendDueReports(fake.db, email, SIGNATURE, new Date("2026-11-13T10:00:00Z")); // Friday 5 AM
      await sendDueReports(fake.db, email, SIGNATURE, FRIDAY_6AM); // fails
      const failed = fake.sqlite.prepare("SELECT error FROM reportLog WHERE date = '2026-11-13'").get() as { error: string };
      await sendDueReports(fake.db, email, SIGNATURE, new Date("2026-11-13T11:01:00Z")); // not on the hour
      await sendDueReports(fake.db, email, SIGNATURE, new Date("2026-11-13T12:00:00Z")); // 7 AM: sent
      await sendDueReports(fake.db, email, SIGNATURE, new Date("2026-11-13T13:00:00Z")); // 8 AM: already sent
      const log = fake.sqlite.prepare("SELECT messageId, error FROM reportLog WHERE date = '2026-11-13'").all();
      const ok = failed?.error.includes("E_RATE_LIMIT_EXCEEDED") && sent.length === 1 && JSON.stringify(log) === JSON.stringify([{ messageId: "m1", error: null }]);
      return ok ? undefined : `sent ${sent.length}, log ${JSON.stringify(log)}`;
    },
  },
  {
    name: "a report asked for by hand goes to Mr. Levine within the minute, any day, once, even while emails are off",
    async run() {
      emailing(false);
      const fake = seeded();
      const { email, sent } = fakeEmail();
      fake.sqlite.prepare("INSERT INTO reportLog (school, date) VALUES ('school.instructure.com', 'now')").run();
      const tuesday = new Date("2026-11-10T19:30:00Z");
      await sendDueReports(fake.db, email, SIGNATURE, tuesday);
      await sendDueReports(fake.db, email, SIGNATURE, new Date(tuesday.getTime() + 60_000));
      const left = fake.sqlite.prepare("SELECT count(*) AS n FROM reportLog WHERE date = 'now'").get() as { n: number };
      return sent.length === 1 && left.n === 0 ? undefined : `sent ${sent.length}, requests left ${left.n}`;
    },
  },
];

let passed = 0;
for (const { name, run } of cases) {
  const problem = await run().catch((error: unknown) => (error instanceof Error ? error.stack : String(error)));
  console.log(`${problem ? "FAIL" : "pass"}  ${name}${problem ? `\n      ${problem}` : ""}`);
  if (!problem) passed++;
}
console.log(`\n${passed}/${cases.length} passed`);
if (passed !== cases.length) process.exit(1);
