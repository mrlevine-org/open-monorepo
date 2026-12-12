// The email to an owner who has left a request's waiting page (#455, ADR 0022): their change is ready, or heyyy
// couldn't make it. From heyyy's one sending address, with a link and nothing else about the change: the owner's words
// stay in heyyy and on the public issue, never in an email.
import type { Database, Mailer } from "./auth.ts";
import type { RequestRow } from "./requests.ts";

const FROM = { email: "signin@heyyy.website", name: "heyyy" };
// The page checks in about every 3 seconds; an owner who hasn't for this long has left.
export const LEFT_MS = 30 * 1000;

export function hasLeft(row: Pick<RequestRow, "seen_at">, now = Date.now()): boolean {
  return row.seen_at === null || now - row.seen_at > LEFT_MS;
}

export type Told = { ready: true; message?: string } | { ready: false; message: string };

// Emails the owner of a request. Never throws: a message that can't be sent must not stop the request.
export async function emailOwner(db: Database, mailer: Mailer, row: RequestRow, told: Told): Promise<void> {
  try {
    const owner = await db.prepare("SELECT email FROM owners WHERE id = ?").bind(row.owner_id).first<{ email: string }>();
    const site = await db.prepare("SELECT title FROM sites WHERE name = ?").bind(row.site_name).first<{ title: string }>();
    if (!owner) return;
    const title = site?.title ?? row.site_name;
    const link = `https://heyyy.website/sites/${row.site_name}/requests/${row.id}`;
    const subject = told.ready ? (told.message ? `heyyy couldn't make that try for ${title}` : `Your change to ${title} is ready`) : `heyyy couldn't make your change to ${title}`;
    const line = told.ready
      ? told.message
        ? `${told.message} Your change from before is still waiting for you.`
        : "Your change is ready. Take a look, and make it live when you like it."
      : `${told.message} Nothing on your site changed.`;
    await mailer.send({
      to: owner.email,
      from: FROM,
      subject,
      text: `${line}\n\n${link}\n\nIf heyyy asks you to sign in, use a code from your email, then open the link again.\n`,
      html: `<p>${escapeHtml(line)}</p>\n<p><a href="${link}">Open your change</a></p>\n<p>If heyyy asks you to sign in, use a code from your email, then open the link again.</p>`,
    });
  } catch (error) {
    console.error("Couldn't email an owner", error instanceof Error ? error.message : "unexpected error");
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
