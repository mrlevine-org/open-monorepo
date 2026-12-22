// A player's plays (ADR 0007): the game reports each one, and classroom trusts it within limits.

// Each game's limits, as classroom trusts its reports (ADR 0007, 0009).
// maxAnswers: most answers in a play. perAnswer: most a score can be an answer. gapMs: one play of a level per gap
// (a little under the play's time, for the network).
const RULES: Record<string, { maxAnswers: number; perAnswer: number; gapMs: number }> = {
  "list-tracer": { maxAnswers: 60, perAnswer: 1, gapMs: 115_000 }, // 2 minutes, at 2 seconds an answer
  "next-word": { maxAnswers: 7, perAnswer: 100, gapMs: 30_000 }, // 7 sentences, a point score each
};
export const GAP_MS = RULES["list-tracer"].gapMs;
export const NEXT_WORD_GAP_MS = RULES["next-word"].gapMs;

// grade and good (ADR 0011) are null on plays from before games graded them.
export type Play = { game: string; level: string; score: number; answers: number; grade: number | null; good: boolean | null };
// best: the best score. top: the best play's grade. extra: good plays besides it. grade: the level's grade.
export type Levels = Record<string, { plays: number; best: number | null; top: number | null; extra: number; grade: number | null }>;

export const PER_EXTRA = 10; // each good play besides the best adds this to the level's grade, up to 100

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const slug = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && SLUG.test(value);

// A play as sent, or why it can't be one.
export function checkPlay(body: unknown): Play | string {
  if (!body || typeof body !== "object") return "Send a play as JSON.";
  const { game, level, score, answers, grade = null, good = null } = body as Record<string, unknown>;
  if (!slug(game) || !slug(level)) return "That isn't a game's level.";
  const rule = RULES[game];
  if (!rule) return "That isn't a game.";
  if (!Number.isInteger(answers) || (answers as number) < 1 || (answers as number) > rule.maxAnswers) return `answers must be 1 to ${rule.maxAnswers}.`;
  const most = (answers as number) * rule.perAnswer;
  if (!Number.isInteger(score) || (score as number) < 0 || (score as number) > most) return `score must be 0 to ${most}.`;
  if ((grade === null) !== (good === null)) return "Send grade and good together.";
  if (grade !== null && (!Number.isInteger(grade) || (grade as number) < 0 || (grade as number) > 100)) return "grade must be 0 to 100.";
  if (good !== null && typeof good !== "boolean") return "good must be true or false.";
  return { game, level, score: score as number, answers: answers as number, grade: grade as number | null, good };
}

// Saves the play unless the player saved one of this level within the game's gap. One statement, so two at once can't both pass.
export async function savePlay(db: D1Database, userId: string, play: Play, now = Date.now()): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `INSERT INTO plays (user_id, game, level, score, answers, created_at, grade, good)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?8, ?9
       WHERE NOT EXISTS (SELECT 1 FROM plays WHERE user_id = ?1 AND game = ?2 AND level = ?3 AND created_at > ?7)`,
    )
    .bind(userId, play.game, play.level, play.score, play.answers, now, now - RULES[play.game].gapMs, play.grade, play.good === null ? null : Number(play.good))
    .run();
  return meta.changes === 1;
}

// Each level's plays and grade (ADR 0011): the best play's grade, plus PER_EXTRA for each other good play, up to 100.
// grade * 2 + good finds the best play's grade and, among equals, one that was good.
export async function readLevels(db: D1Database, userId: string, game: string): Promise<Levels> {
  const { results } = await db
    .prepare(
      `SELECT level, count(*) AS plays, max(CASE WHEN score * 2 >= answers THEN score END) AS best,
         max(grade * 2 + good) AS top, coalesce(sum(good), 0) AS goods
       FROM plays WHERE user_id = ? AND game = ? GROUP BY level`,
    )
    .bind(userId, game)
    .all<{ level: string; plays: number; best: number | null; top: number | null; goods: number }>();
  return Object.fromEntries(
    results.map(({ level, plays, best, top: packed, goods }) => {
      if (packed === null) return [level, { plays, best, top: null, extra: 0, grade: null }];
      const top = Math.floor(packed / 2);
      const extra = goods - (packed % 2);
      return [level, { plays, best, top, extra, grade: Math.min(100, top + extra * PER_EXTRA) }];
    }),
  );
}
