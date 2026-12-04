// An owner's sites (issue #71): reserve a name in D1, then create the repo in Artifacts.
import type { Database, Owner } from "./auth.ts";
import { createSite, type Artifacts } from "./sites.ts";

export const MAX_SITES = 3;
export const MAX_TITLE = 80;

export interface Site {
  name: string;
  title: string;
  created_at: number;
}

export type CreateResult = { ok: true; site: Site } | { ok: false; reason: string };

export async function sitesFor(db: Database, owner: Owner): Promise<Site[]> {
  const { results } = await db
    .prepare("SELECT name, title, created_at FROM sites WHERE owner_id = ? ORDER BY created_at")
    .bind(owner.id)
    .all<Site>();
  return results;
}

// "Grandma's Bakery!" -> "grandmas-bakery". Always 2 to 50 characters, so a suffix still fits Artifacts' 63.
export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  return slug.length >= 2 ? slug : `site-${slug || "new"}`.slice(0, 50);
}

export async function ownsSite(db: Database, owner: Owner, name: string): Promise<boolean> {
  const row = await db.prepare("SELECT 1 AS yes FROM sites WHERE name = ? AND owner_id = ?").bind(name, owner.id).first<{ yes: number }>();
  return row !== null;
}

export async function createOwnerSite(db: Database, artifacts: Artifacts, owner: Owner, rawTitle: string, now = Date.now(), about = ""): Promise<CreateResult> {
  const title = rawTitle.trim().replace(/\s+/g, " ");
  if (!title) return { ok: false, reason: "Give your site a name." };
  if (title.length > MAX_TITLE) return { ok: false, reason: `Keep the name to ${MAX_TITLE} characters or fewer.` };

  const count = await db.prepare("SELECT COUNT(*) AS n FROM sites WHERE owner_id = ?").bind(owner.id).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_SITES) return { ok: false, reason: `You can have up to ${MAX_SITES} sites for now.` };

  const slug = slugify(title);
  for (const name of [slug, `${slug}-${randomSuffix()}`]) {
    // Reserve the name first: the primary key makes this fail if anyone already has it.
    const reserved = await db
      .prepare("INSERT INTO sites (name, owner_id, title, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (name) DO NOTHING")
      .bind(name, owner.id, title, now)
      .run();
    if (reserved.meta.changes !== 1) continue;
    try {
      await createSite(artifacts, name, title, undefined, about);
      return { ok: true, site: { name, title, created_at: now } };
    } catch {
      // The repo couldn't be made (for example, the name exists in Artifacts already): free the name, try the next.
      await db.prepare("DELETE FROM sites WHERE name = ?").bind(name).run();
    }
  }
  return { ok: false, reason: "heyyy couldn't create the site just now. Please try again." };
}

function randomSuffix(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return [...crypto.getRandomValues(new Uint8Array(4))].map((b) => alphabet[b % alphabet.length]).join("");
}
