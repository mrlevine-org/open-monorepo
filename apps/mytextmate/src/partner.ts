// Our partner school: the one that pays for MyTextMate, so its students text its keyword to start. Its name and terms
// are the Worker secret PARTNER_SCHOOL, as JSON, so the open code names no partner (2026-12-27). Read when it's needed,
// not at startup. Without it (someone else's copy, or a typo in the secret) there's no partner: no keyword, no win-back
// invites and no weekly report, and everything else works.
import { env } from "cloudflare:workers";

export interface Partner {
  name: string; // as texts say it, e.g. "UCF"
  keyword: string; // what students text to start, lowercase; also saved as how they started (users.source)
  domain: string; // its Canvas address
  minimum?: number; // our texting company's monthly minimum in dollars, for the park's water tower
}

export function partner(): Partner | null {
  const saved = (env as { PARTNER_SCHOOL?: string }).PARTNER_SCHOOL;
  if (!saved) return null;
  try {
    const { name, keyword, domain, minimum } = (JSON.parse(saved) ?? {}) as Partial<Partner>;
    // Plain characters only, since the park writes the keyword and address into its queries.
    if (name && /^[a-z0-9]+$/i.test(keyword ?? "") && /^[a-z0-9.-]+$/.test(domain ?? "")) return { name, keyword: keyword!.toLowerCase(), domain: domain!, minimum };
  } catch {
    // Said below. The value itself never goes in the logs.
  }
  console.error("PARTNER_SCHOOL isn't readable: it needs a name, a keyword and a domain, as JSON");
  return null;
}
