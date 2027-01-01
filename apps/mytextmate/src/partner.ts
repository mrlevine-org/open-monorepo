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
    const school = readable(JSON.parse(saved));
    if (school) return school;
  } catch {
    // Said below. The value itself never goes in the logs.
  }
  console.error("PARTNER_SCHOOL isn't readable: it needs a name, a keyword and a domain, as JSON");
  return null;
}

// Every school that pays: our partner school, then each college that signed itself up and launched (ADR 0007), from the
// Worker secret PAYING_COLLEGES, a JSON list of the same settings. It's a secret of its own, so a typo in a new college
// never touches our partner school. Each gets its keyword and its weekly report, and its students are free; the park's
// counts and the win-back invites are still our partner school's alone.
export function payingSchools(): Partner[] {
  const first = partner();
  const schools = first ? [first] : [];
  try {
    for (const each of JSON.parse((env as { PAYING_COLLEGES?: string }).PAYING_COLLEGES || "[]") as unknown[]) {
      const school = readable(each);
      if (school && !schools.some(({ keyword, domain }) => keyword === school.keyword || domain === school.domain)) schools.push(school);
      else console.error("A college in PAYING_COLLEGES was skipped: it needs a name, and a keyword and a domain no other school has");
    }
  } catch {
    console.error("PAYING_COLLEGES isn't readable: it needs a JSON list of schools");
  }
  return schools;
}

// Plain characters only, since the park writes the keyword and address into its queries.
function readable(saved: unknown): Partner | null {
  const { name, keyword, domain, minimum } = (saved ?? {}) as Partial<Partner>;
  return name && /^[a-z0-9]+$/i.test(keyword ?? "") && /^[a-z0-9.-]+$/.test(domain ?? "") ? { name, keyword: keyword!.toLowerCase(), domain: domain!, minimum } : null;
}
