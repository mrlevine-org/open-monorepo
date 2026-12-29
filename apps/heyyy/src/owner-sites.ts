// An owner's sites (issue #71).
import type { Database, Owner } from "./auth.ts";

export interface Site {
  name: string;
  title: string;
  created_at: number;
}

export async function sitesFor(db: Database, owner: Owner): Promise<Site[]> {
  const { results } = await db
    .prepare("SELECT name, title, created_at FROM sites WHERE owner_id = ? ORDER BY created_at")
    .bind(owner.id)
    .all<Site>();
  return results;
}

export async function ownsSite(db: Database, owner: Owner, name: string): Promise<boolean> {
  const row = await db.prepare("SELECT 1 AS yes FROM sites WHERE name = ? AND owner_id = ?").bind(name, owner.id).first<{ yes: number }>();
  return row !== null;
}
