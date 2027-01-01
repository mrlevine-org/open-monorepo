// A paying school's weekly usage report (school reports slice 3, 2026-11-09), Fridays at 6 AM Eastern, by Cloudflare
// Email to Mr. Levine, who forwards it to the school (decided 2026-11-09). Its job is to show how much students use it (Mr.
// Levine, 2026-11-09), so it counts only students actively using MyTextMate (a fresh start: accounts from past years whose
// Canvas connection ended aren't users), leads with the change since the last report, shows what MyTextMate did that
// week in totals only, counts opt-outs only that week and only from students who were getting their list, and keeps
// legacy's look and its CSV columns. The binding can send only to the addresses in wrangler.jsonc.
// Every Friday saves the counts in reportLog, for the next report's change and /reflect's trend, even while a school's
// emails are off (`emailing`). Our partner school's went on 2026-11-19, then off for good 2026-11-21 (Mr. Levine);
// Fridays still save the counts, which the park's Office bars read.

import { toLocal } from "./core/time";
import { type Partner, partner, payingSchools } from "./partner";
import { peakActive as peakOf, signalsSql, type Signal } from "./core/active";

const TIME_ZONE = "America/New_York";
const SEND_HOUR = 6;
const DAY = 86_400_000;
const WEEK = 7 * DAY;
const FROM = { email: "reports@mytextmate.com", name: "MyTextMate" };
const TO = "charlie@mytextmate.com";
const BCC = "charlie@mytextmate.com";
// The site logo with its white text made dark (public/site/img/mytextmate-logo-dark.png), since emails are white.
const LOGO = "https://www.mytextmate.com/site/img/mytextmate-logo-dark.png";

// Whether our partner school's Friday email goes out. A college that signed itself up always gets its own (ADR 0007).
export const FRIDAYS = { emailing: false };

// Who signs the email (the Worker secret REPORT_SIGNATURE, as JSON), kept out of the code.
export interface Signature {
  name: string;
  title: string;
  phone: string;
  email: string;
  website: string;
  meeting?: string;
}

// Only the first two are users in the report; the rest are counted for /reflect.
export type Status = "Receiving texts" | "Nothing due" | "Needs to reconnect Canvas" | "Opted out" | "Number can't get texts";
const ACTIVE: Status[] = ["Receiving texts", "Nothing due"];
interface Row {
  id: string;
  legalName: string | null;
  schoolEmail: string | null;
  start: string;
  inactiveSince: string | null;
  status: Status;
}
export interface Counts {
  texted: number; // active students this week, by the park's rule (src/core/active.ts; Mr. Levine, 2026-11-19; it was any list, reply, reminder or habit text): the headline
  users: number;
  receiving: number;
  nothingDue: number;
  stoppedThisWeek: number;
  connected: number;
  lists: number;
  examHeadsUps: number;
  deadlinesAhead: number;
  // For /reflect only, never in the email.
  students: number;
  reconnect: number;
  optedOut: number;
  unreachable: number;
}
type Last = { date: string; texted: number } | null;

// A report asked for by hand (`npm run report`), sent by the next minute's job: a reportLog row dated "now". It always
// emails Mr. Levine, as a preview, even while the school's emails are off.
const BY_HAND = "now";

// Called every minute. Each Friday from 6 AM Eastern, saves each school's counts and emails the report if that school's
// emails are on (a failed one is tried again each hour that day); also sends any report asked for by hand.
export async function sendDueReports(db: D1Database, email: SendEmail, signature: Signature | null, now: Date): Promise<void> {
  const reports = payingSchools();
  const today = toLocal(now, TIME_ZONE).toISOString().slice(0, 10);
  const { results: asked } = await db.prepare("SELECT school FROM reportLog WHERE date = ?").bind(BY_HAND).all<{ school: string }>();
  for (const { school } of asked) {
    await db.prepare("DELETE FROM reportLog WHERE school = ? AND date = ?").bind(school, BY_HAND).run();
    const report = reports.find(({ domain }) => domain === school);
    if (report) await runReport(db, email, signature, report, now, `${today} by hand ${now.toISOString()}`, true);
  }
  const local = toLocal(now, TIME_ZONE);
  if (local.getUTCDay() !== 5 || local.getUTCHours() < SEND_HOUR || now.getUTCMinutes() !== 0) return;
  for (const report of reports) await runReport(db, email, signature, report, now, today, report.domain === partner()?.domain ? FRIDAYS.emailing : true);
}

// Saves one school's counts for `date`, and emails the report if `emailing`, unless that's already done.
async function runReport(db: D1Database, email: SendEmail, signature: Signature | null, report: Partner, now: Date, date: string, emailing: boolean) {
  const claimed = await db
    .prepare("INSERT INTO reportLog (school, date, emailed) VALUES (?, ?, ?) ON CONFLICT (school, date) DO UPDATE SET error = NULL WHERE error IS NOT NULL")
    .bind(report.domain, date, emailing ? 1 : 0)
    .run();
  if (claimed.meta.changes !== 1) return;
  try {
    // The last Friday's counts (a by-hand report is a preview, so the change is always week to week).
    const last = await db
      .prepare("SELECT date, texted FROM reportLog WHERE school = ? AND length(date) = 10 AND date < ? AND texted IS NOT NULL ORDER BY date DESC LIMIT 1")
      .bind(report.domain, date.slice(0, 10))
      .first<NonNullable<Last>>();
    const rows = await reportRows(db, report.domain, now);
    const counts = await weekCounts(db, report.domain, rows, now);
    const messageId = emailing ? (await email.send(reportEmail(report, rows, counts, last, signature, now))).messageId : null;
    const fields = Object.keys(counts) as (keyof Counts)[];
    await db
      .prepare(`UPDATE reportLog SET messageId = ?, error = NULL, ${fields.map((field) => `${field} = ?`).join(", ")} WHERE school = ? AND date = ?`)
      .bind(messageId, ...fields.map((field) => counts[field]), report.domain, date)
      .run();
    console.log(`School report for ${report.name} ${emailing ? "sent" : "saved, not emailed"}: ${counts.users} users, ${counts.receiving} receiving texts`);
  } catch (error) {
    const why = error instanceof Error ? `${(error as { code?: string }).code ?? ""} ${error.message}`.trim() : String(error);
    await db.prepare("UPDATE reportLog SET error = ? WHERE school = ? AND date = ?").bind(why.slice(0, 500), report.domain, date).run();
    console.error(`School report for ${report.name} failed: ${why}`);
  }
}

// Every student who connected the school's Canvas, with a true status, in this order: they opted out, their number
// refuses texts, their Canvas login stopped working, nothing's on their list (already told "all clear"), or they get
// their list. inactiveSince, the day they stopped getting texts, is kept for /reflect and a later clean-up: legacy's
// for students moved that way, else the first Friday that saw it, cleared when they're back.
export async function reportRows(db: D1Database, domain: string, now: Date): Promise<Row[]> {
  const { results } = await db
    .prepare(
      `SELECT u.id, u.legalName, u.schoolEmail, COALESCE(u.signedUpAt, u.createdAt) AS start, u.inactiveSince,
        CASE WHEN u.optedOut = 1 THEN 'Opted out'
             WHEN EXISTS (SELECT 1 FROM contacts k WHERE k.userId = u.id AND k.stoppedAt IS NOT NULL) THEN 'Number can''t get texts'
             WHEN c.brokenAt IS NOT NULL THEN 'Needs to reconnect Canvas'
             WHEN u.quietKey = 'clear' THEN 'Nothing due'
             ELSE 'Receiving texts' END AS status
      FROM users u JOIN connections c ON c.userId = u.id AND c.input = 'canvas' AND c.domain = ?
      ORDER BY start, u.id`,
    )
    .bind(domain)
    .all<Row>();
  const at = now.toISOString();
  const updates: D1PreparedStatement[] = [];
  for (const row of results) {
    if (row.status === "Receiving texts" && row.inactiveSince) row.inactiveSince = null;
    else if (row.status !== "Receiving texts" && !row.inactiveSince) row.inactiveSince = at;
    else continue;
    updates.push(db.prepare("UPDATE users SET inactiveSince = ? WHERE id = ?").bind(row.inactiveSince, row.id));
  }
  for (let i = 0; i < updates.length; i += 100) await db.batch(updates.slice(i, i + 100));
  return results;
}

// The headline (Mr. Levine, 2026-11-20): the most students active at the same moment (src/core/active.ts) from `since`
// to `now`, among those with a Canvas connection at the school. Every count of active users is a peak over its span, as
// in the park's War Room.
export async function peakActive(db: D1Database, domain: string, since: Date, now: Date): Promise<number> {
  const keep = `EXISTS (SELECT 1 FROM connections AS c WHERE c.userId = u.id AND c.input = 'canvas' AND c.domain = ?2)`;
  const { results } = await db.prepare(signalsSql("1", keep)).bind(since.toISOString(), domain).all<Signal>();
  return peakOf(results, [[since.toISOString(), now.toISOString()]])[0];
}

// The week's totals, never anything about one student: lists texted, how many opened with an exam heads-up (see
// src/core/exams.ts for its wording), Canvas connections made, deadlines ahead on the lists of those receiving, and
// STOPs from students who had been getting their list (a STOP in reply to a win-back invite isn't an active student
// leaving: Mr. Levine, 2026-11-09).
async function weekCounts(db: D1Database, domain: string, rows: Row[], now: Date): Promise<Counts> {
  const since = new Date(now.getTime() - WEEK).toISOString();
  const week = await db
    .prepare(
      `SELECT
        (SELECT count(*) FROM connections c WHERE c.input = 'canvas' AND c.domain = ?1 AND c.brokenAt IS NULL AND c.connectedAt >= ?2) AS connected,
        (SELECT count(*) FROM messages m JOIN connections c ON c.userId = m.userId AND c.input = 'canvas' AND c.domain = ?1
          WHERE m.kind = 'digest' AND m.direction = 'out' AND m.status = 'sent' AND m.createdAt >= ?2) AS lists,
        (SELECT count(*) FROM messages m JOIN connections c ON c.userId = m.userId AND c.input = 'canvas' AND c.domain = ?1
          WHERE m.kind = 'digest' AND m.direction = 'out' AND m.status = 'sent' AND m.createdAt >= ?2
            AND (m.body LIKE '%Good luck on %' OR m.body LIKE '%Exam today:%' OR m.body LIKE '%Exam tomorrow:%' OR m.body LIKE '%Exam in % days:%' OR m.body LIKE '%Exams: %')) AS examHeadsUps,
        (SELECT count(*) FROM events e JOIN connections c ON c.userId = e.userId AND c.input = 'canvas' AND c.domain = ?1 AND c.brokenAt IS NULL
          JOIN users u ON u.id = e.userId AND u.optedOut = 0
          WHERE e.input = 'canvas' AND e.done = 0 AND e.hidden = 0 AND e.dateTime >= ?3 AND e.dateTime < ?4) AS deadlinesAhead,
        (SELECT count(DISTINCT s.userId) FROM messages s JOIN connections c ON c.userId = s.userId AND c.input = 'canvas' AND c.domain = ?1
          WHERE s.direction = 'in' AND s.actions = 'stop' AND s.createdAt >= ?2
            AND EXISTS (SELECT 1 FROM messages d WHERE d.userId = s.userId AND d.kind = 'digest' AND d.direction = 'out' AND d.status = 'sent'
              AND d.createdAt < s.createdAt AND d.createdAt >= ?5)) AS stoppedThisWeek`,
    )
    .bind(domain, since, now.toISOString(), new Date(now.getTime() + WEEK).toISOString(), new Date(now.getTime() - WEEK - 30 * DAY).toISOString())
    .first<Pick<Counts, "connected" | "lists" | "examHeadsUps" | "deadlinesAhead" | "stoppedThisWeek">>();
  const count = (status: Status) => rows.filter((row) => row.status === status).length;
  return {
    texted: await peakActive(db, domain, new Date(since), now),
    users: rows.filter((row) => ACTIVE.includes(row.status)).length,
    receiving: count("Receiving texts"),
    nothingDue: count("Nothing due"),
    stoppedThisWeek: week?.stoppedThisWeek ?? 0,
    connected: week?.connected ?? 0,
    lists: week?.lists ?? 0,
    examHeadsUps: week?.examHeadsUps ?? 0,
    deadlinesAhead: week?.deadlinesAhead ?? 0,
    students: rows.length,
    reconnect: count("Needs to reconnect Canvas"),
    optedOut: count("Opted out"),
    unreachable: count("Number can't get texts"),
  };
}

// The email, in legacy's shape (a title bar, "Good Morning", the numbers, a signature) with the change since the last
// report up top, and the CSV of active students attached with legacy's columns and file name.
export function reportEmail(report: Partner, rows: Row[], counts: Counts, last: Last, signature: Signature | null, now: Date) {
  const n = (value: number) => value.toLocaleString("en-US");
  const percent = (value: number, of: number) => (of ? Math.round((value / of) * 1000) / 10 : 0);
  const share = (value: number) => `${n(value)} (${Math.round(percent(value, counts.users))}%)`;
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: TIME_ZONE });
  const local = toLocal(now, TIME_ZONE).toISOString().slice(0, 10);
  const [year, month, date] = local.split("-");
  const title = `MyTextMate at ${report.name} Data Report ${month}-${date}-${year}`;
  const lastDay = last ? new Date(`${last.date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "";
  // The students who got a text this week, the same number the park shows (Mr. Levine, 2026-11-18).
  const change = last ? counts.texted - last.texted : 0;
  const headline =
    `${n(counts.texted)} students got their deadlines by text this week` +
    (last ? (change > 0 ? `, up ${n(change)} since ${lastDay}.` : change < 0 ? `, down ${n(-change)} since ${lastDay}.` : `, the same as ${lastDay}.`) : ".");
  const users = [`${share(counts.receiving)} Receiving texts`, `${share(counts.nothingDue)} Connected, nothing due right now`];
  const week = [
    `${n(counts.lists)} daily lists texted`,
    `${n(counts.examHeadsUps)} with an exam heads-up`,
    `${n(counts.connected)} students connected Canvas`,
    `${n(counts.deadlinesAhead)} Canvas deadlines coming up in the next 7 days`,
    `${n(counts.stoppedThisWeek)} ${counts.stoppedThisWeek === 1 ? "student" : "students"} opted out (${percent(counts.stoppedThisWeek, counts.users)}% of users)`,
  ];
  const usersLine = `${n(counts.users)} students use MyTextMate at ${report.name}:`;
  const text = [
    title,
    "",
    "Good Morning,",
    "",
    "Here is your weekly data report.",
    "",
    headline,
    "",
    usersLine,
    ...users.map((line) => `- ${line}`),
    "",
    "This week:",
    ...week.map((line) => `- ${line}`),
    "",
    "Please let me know if you have any questions. Thank you!",
    "",
    "Kind regards,",
    ...(signature ? [`${signature.name} | ${signature.title}`, signature.phone, signature.email, signature.website, ...(signature.meeting ? [`Schedule a meeting with me: ${signature.meeting}`] : [])] : ["MyTextMate"]),
  ].join("\n");

  const p = (inner: string) => `<p style="margin:0 0 16px">${inner}</p>`;
  const list = (items: string[]) => `<ul style="margin:0 0 16px;padding-left:24px">${items.map((item) => `<li style="margin:0 0 6px">${escapeHtml(item)}</li>`).join("")}</ul>`;
  const html = `<!doctype html><html><body style="margin:0;background:#ffffff;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#222222">
<div style="background:#333333;color:#ffffff;padding:20px 24px;font-size:26px;font-weight:bold;line-height:1.2">${escapeHtml(title)}</div>
<div style="padding:24px;max-width:600px">
${p("Good Morning,")}
${p("Here is your weekly data report.")}
${p(`<strong>${escapeHtml(headline)}</strong>`)}
${p(escapeHtml(usersLine))}
${list(users)}
${p("This week:")}
${list(week)}
${p("Please let me know if you have any questions. Thank you!")}
${p("<em>Kind regards,</em>")}
${
  signature
    ? `<p style="margin:0"><strong>${escapeHtml(signature.name)} | ${escapeHtml(signature.title)}</strong></p>
<p style="margin:4px 0"><img src="${LOGO}" alt="MyTextMate" width="220" style="display:block;border:0"></p>
<p style="margin:0">${escapeHtml(signature.phone)}<br>${escapeHtml(signature.email)}<br><a href="https://${escapeHtml(signature.website)}">${escapeHtml(signature.website)}</a>${signature.meeting ? `<br><a href="${escapeHtml(signature.meeting)}">Schedule a meeting with me!</a>` : ""}</p>`
    : p("MyTextMate")
}
</div></body></html>`;

  // Users only, legacy's columns. End Date stays for our partner school's spreadsheets, empty now that every row is a user.
  const csv = [
    "Name,Email,Start Date,End Date,Status",
    ...rows
      .filter((row) => ACTIVE.includes(row.status))
      .map((row) => [row.legalName ?? "", row.schoolEmail ?? "", day(row.start), "", row.status === "Nothing due" ? "Connected, nothing due right now" : row.status].map(csvField).join(",")),
  ].join("\r\n");
  return {
    from: FROM,
    to: TO,
    bcc: BCC,
    replyTo: BCC,
    subject: title,
    text,
    html,
    attachments: [{ content: new TextEncoder().encode(csv), filename: `mytextmate-${report.name.toLowerCase()}-data-${local}.csv`, type: "text/csv", disposition: "attachment" as const }],
  };
}

// The Worker secret REPORT_SIGNATURE, or none (the email then signs "MyTextMate").
export function parseSignature(json: string | undefined): Signature | null {
  try {
    const value = json ? (JSON.parse(json) as Signature) : null;
    return value?.name && value.email ? value : null;
  } catch {
    return null;
  }
}

// A CSV field, quoted when it holds a comma, quote or line break (legacy's didn't quote, so a comma in a name split it).
function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
