// Misses (#89, heyyy ADR 0004): what heyyy couldn't do, saved so Mr. Levine can group them into roadmap issues.
import type { Database } from "./auth.ts";

export async function recordMiss(db: Database, site: string, requestId: string, part: string, reason: string, now = Date.now()): Promise<void> {
  await db.prepare("INSERT INTO misses (site_name, request_id, part, reason, created_at) VALUES (?, ?, ?, ?, ?)").bind(site, requestId, part, reason, now).run();
}
