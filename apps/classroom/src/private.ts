// Says whether text about to be published has a private word in it (ADR 0014). It answers only Mr. Levine's GitHub account, never says
// which word it found, and never saves or logs the text or the sign-in.
const MR_LEVINE = 290538515; // his GitHub account's number, which stays the same if its name changes
export const MOST = 4_000_000; // characters in one request

type Ask = typeof fetch;

async function isMrLevine(authorization: string | null, ask: Ask): Promise<boolean> {
  if (!authorization?.startsWith("Bearer ")) return false;
  const answer = await ask("https://api.github.com/user", { headers: { authorization, "user-agent": "classroom", accept: "application/vnd.github+json" } });
  if (answer.status >= 500 || answer.status === 429) throw new Error(`GitHub answered ${answer.status}`);
  return answer.ok && ((await answer.json()) as { id?: number }).id === MR_LEVINE;
}

// The places in `texts` that have a private word, found whole, in any case, even across a line break.
export function findWords(texts: string[], words: string[]): number[] {
  const patterns = words.map((word) => new RegExp(`(?<![A-Za-z0-9])${word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![A-Za-z0-9])`, "i"));
  return texts.flatMap((text, at) => (patterns.some((pattern) => pattern.test(text)) ? [at] : []));
}

export async function privateCheck(request: Request, db: D1Database, ask: Ask = fetch): Promise<{ status: number; body: unknown }> {
  const no = (status: number, error: string) => ({ status, body: { error } });
  try {
    if (!(await isMrLevine(request.headers.get("authorization"), ask))) return no(403, "Only Mr. Levine can ask.");
  } catch {
    return no(503, "GitHub can't say who this is right now.");
  }
  const raw = await request.text();
  if (raw.length > MOST) return no(413, "Too much text at once.");
  let texts: unknown;
  try { texts = (JSON.parse(raw) as { texts?: unknown }).texts; } catch { /* not JSON: refused below */ }
  if (!Array.isArray(texts) || !texts.every((text) => typeof text === "string")) return no(400, "Send { texts: [...] }.");
  const { results } = await db.prepare("SELECT word FROM private_words").all<{ word: string }>();
  // An empty list would call everything fine.
  if (!results.length) return no(503, "The private list is empty.");
  return { status: 200, body: { stop: findWords(texts, results.map((row) => row.word)) } };
}
