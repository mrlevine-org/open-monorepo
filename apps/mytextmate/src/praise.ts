// Feedback marked as praise or not, for the park's gazebo (5th house: admiration only, Mr. Levine, 2026-11-18). Every
// 5 minutes, up to 10 pieces of feedback not marked yet are read by the AI, one short question each; iPhone reactions are
// marked without it. The main interpreter's prompt is untouched, so its test suite isn't affected.

const MODEL = "@cf/openai/gpt-oss-120b";
type Answer = { response?: unknown; choices?: { message?: { content?: unknown } }[] };

export function reactionPraise(body: string): 0 | 1 | null {
  if (/^(Loved|Liked|Laughed at)\s/.test(body)) return 1;
  if (/^(Disliked|Questioned|Emphasized)\s/.test(body)) return 0;
  return null;
}

export async function markPraise(db: D1Database, ai: Ai): Promise<number> {
  const { results } = await db.prepare("SELECT id, body FROM feedback WHERE praise IS NULL ORDER BY createdAt DESC LIMIT 10").all<{ id: string; body: string | null }>();
  let marked = 0;
  for (const row of results) {
    const body = (row.body ?? "").trim();
    let praise = body ? reactionPraise(body) : 0;
    if (praise === null) {
      const result = (await ai.run(MODEL, {
        messages: [
          { role: "system", content: "You sort feedback that people texted to MyTextMate, a service that texts them a daily list of what's coming up. Answer with one word: yes if the feedback is praise, thanks or admiration for MyTextMate, no if it's a complaint, a bug, a request, a question or neutral." },
          { role: "user", content: body.slice(0, 600) },
        ],
        max_tokens: 400,
      })) as Answer;
      const raw = result.response ?? result.choices?.[0]?.message?.content;
      const word = String(raw ?? "").trim().toLowerCase();
      if (!/^(yes|no)\b/.test(word)) continue; // unreadable: tried again next time
      praise = word.startsWith("yes") ? 1 : 0;
    }
    await db.prepare("UPDATE feedback SET praise = ? WHERE id = ?").bind(praise, row.id).run();
    marked++;
  }
  return marked;
}
