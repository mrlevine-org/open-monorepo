// Our partner school: the one that pays for MyTextMate, so its students text its keyword to start. Its name and terms
// are the Worker secret PARTNER_SCHOOL, as JSON, so the open code names no partner (2026-12-27). Read when it's needed,
// not at startup. Without it (someone else's copy, or a typo in the secret) there's no partner: no keyword, no win-back
// invites and no weekly report, and everything else works.
import { env } from "cloudflare:workers";

export interface Partner {
  name: string; // as texts say it, e.g. "UCF"
  keyword: string; // what students text to start, lowercase; also saved as how they started (users.source)
  domain: string; // its Canvas address
}

export function partner(): Partner | null {
  const saved = (env as { PARTNER_SCHOOL?: string }).PARTNER_SCHOOL;
  if (!saved) return null;
  try {
    const { name, keyword, domain } = (JSON.parse(saved) ?? {}) as Partial<Partner>;
    if (name && keyword && domain) return { name, keyword: keyword.toLowerCase(), domain };
  } catch {
    // Said below. The value itself never goes in the logs.
  }
  console.error("PARTNER_SCHOOL isn't readable: it needs a name, a keyword and a domain, as JSON");
  return null;
}
