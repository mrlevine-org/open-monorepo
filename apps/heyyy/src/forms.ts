// Site forms (#105, heyyy ADR 0019): a form on a site posts to /api/form on the site's own address, and heyyy
// emails every field to the site's owner. Nothing is stored but a count, and a site gets at most 50 a day.
import type { Database, Mailer } from "./auth.ts";
import { startOfDay } from "./caps.ts";
import { escape, html } from "./page.ts";

export const FORM_PATH = "/api/form";
export const MAX_PER_DAY = 50;
const MAX_BODY = 100_000;
const MAX_FIELDS = 60;
const MAX_VALUE = 2000;
const MAX_LABEL = 100;
// Form email only ever goes out from this one address (wrangler.jsonc); the visitor's address is the reply-to.
const FROM = { email: "signin@heyyy.website", name: "heyyy" };
// Fields heyyy reads itself: the trap, and where to send the visitor afterwards.
const TRAP = "website";
const THANKS = "_thanks";

// The fields as [label, value] rows: blanks and heyyy's own fields left out, a repeated name (checkboxes) joined.
export function collectFields(form: FormData): [string, string][] {
  const rows = new Map<string, string>();
  for (const [name, raw] of form) {
    if (name === TRAP || name === THANKS || typeof raw !== "string") continue;
    const value = raw.trim().slice(0, MAX_VALUE);
    const label = name.trim().slice(0, MAX_LABEL);
    if (!value || !label) continue;
    rows.set(label, rows.has(label) ? `${rows.get(label)}, ${value}` : value);
    if (rows.size >= MAX_FIELDS) break;
  }
  return [...rows];
}

// A thank-you page on the site itself, or null: only a path on the same site is followed, never another address.
export function thanksPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const path = raw.trim();
  return /^\/(?![/\\])[^\s]*$/.test(path) && path.length <= 200 ? path : null;
}

// Counts one submission against the site's day. False once the day's 50 are used.
async function countSubmission(db: Database, site: string, now: number): Promise<boolean> {
  const day = startOfDay(now);
  await db.prepare("DELETE FROM form_counts WHERE site_name = ? AND day < ?").bind(site, day).run();
  const counted = await db
    .prepare("INSERT INTO form_counts (site_name, day, submissions) VALUES (?, ?, 1) ON CONFLICT (site_name, day) DO UPDATE SET submissions = submissions + 1 WHERE submissions < ?")
    .bind(site, day, MAX_PER_DAY)
    .run();
  return counted.meta.changes === 1;
}

const page = (status: number, title: string, body: string) => html(title, `<h1>${escape(title)}</h1>\n${body}`, status);
const back = `<p><a href="javascript:history.back()">Go back</a></p>`;

export async function submitForm(db: Database, mailer: Mailer, request: Request, site: string, now = Date.now()): Promise<Response> {
  const origin = new URL(request.url).origin;
  const found = await db
    .prepare("SELECT sites.title AS title, owners.email AS email FROM sites JOIN owners ON owners.id = sites.owner_id WHERE sites.name = ?")
    .bind(site)
    .first<{ title: string; email: string }>();
  if (!found) return page(404, "No site here", `<p>There's no site at this address.</p>`);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return page(413, "That's too much to send", `<p>Please send less, and try again.</p>${back}`);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return page(400, "That didn't send", `<p>heyyy couldn't read the form. Please go back and try again.</p>${back}`);
  }
  const thanks = thanksPath(form.get(THANKS));
  const done = () => (thanks ? new Response(null, { status: 303, headers: { location: `${origin}${thanks}` } }) : page(200, "Thank you!", `<p>Your message was sent.</p><p><a href="/">Back to ${escape(found.title)}</a></p>`));

  // Bots fill in the hidden field; pretend it worked so they move on. It isn't counted or sent.
  if (form.get(TRAP)) return done();

  const rows = collectFields(form);
  if (rows.length === 0) return page(400, "Nothing to send", `<p>The form was empty. Please fill it in and try again.</p>${back}`);
  if (!(await countSubmission(db, site, now))) return page(429, "Too many messages today", `<p>${escape(found.title)} has had a lot of messages today. Please try again tomorrow.</p>`);

  const replyTo = rows.find(([label]) => label.toLowerCase() === "email")?.[1];
  try {
    await mailer.send({
      to: found.email,
      from: { email: FROM.email, name: `${found.title} (via heyyy)` },
      replyTo: replyTo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo) ? { email: replyTo, name: rows.find(([label]) => label.toLowerCase() === "name")?.[1] } : undefined,
      subject: `${found.title}: new message from your site`.slice(0, 200),
      text: rows.map(([label, value]) => `${label}: ${value}`).join("\n"),
      html: `<table cellpadding="6" style="border-collapse:collapse;font-family:sans-serif">${rows
        .map(([label, value]) => `<tr><th align="left" valign="top">${escape(label)}</th><td>${escape(value).replace(/\n/g, "<br>")}</td></tr>`)
        .join("")}</table>`,
    });
  } catch (error) {
    console.error("Form email failed", site, error);
    return page(500, "That didn't send", `<p>Sorry, heyyy couldn't send your message. Please try again in a few minutes.</p>${back}`);
  }
  return done();
}
