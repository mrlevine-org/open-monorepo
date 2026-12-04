// The start quiz (#169, #199, ADRs 0011, 0014 and 0016): three fixed questions, one per screen, then the site's name.
// The AI writes the options from the owner's other sites and earlier answers. The answers become the brief's About
// section, in the site's first commit. Answering doesn't count toward the cap: these aren't requests.
import type { Database } from "./auth.ts";
import { cleanOptions, type Option } from "./click-quiz.ts";

export const MAX_ANSWER = 200;

// The request heyyy makes for the owner when the quiz is done (#170). The AI reads the brief on every request, so
// this is enough. The owner sees it as "You asked". Caps (#132) don't count it: the owner didn't ask.
export const FIRST_DRAFT = "Write my site's first draft from my answers: a home page that says what it's for, who it's for, and what visitors should do there.";

export interface Question {
  ask: string;
  // The owner can pick several answers (#202).
  multi?: boolean;
  // Always heyyy's own options, never the AI's: for a question the AI has nothing to go on for.
  fixed?: boolean;
  // Extra guidance for the AI, when the question needs it.
  hint?: string;
  // How the answer reads in the brief's About section.
  about: string;
  // heyyy's own options: always for a fixed question, and whenever the AI can't answer, so the quiz never blocks.
  fallback: Option[];
}

const option = (label: string, description: string, recommended = false): Option => ({ label, description, recommended });

export const QUESTIONS: Question[] = [
  {
    ask: "What's your site for?",
    // Asked first, with no name or earlier answers yet, and other sites are usually unrelated.
    fixed: true,
    about: "For",
    fallback: [
      option("Telling people about my business", "What you offer, where you are, and how to reach you.", true),
      option("Showing my work or hobby", "Photos and stories about what you make or do."),
      option("Keeping family and friends up to date", "News and pictures for the people close to you."),
      option("A school project", "Something you're making for a class."),
    ],
  },
  {
    ask: "Who visits it?",
    about: "Visitors",
    // Most sites have more than one kind of visitor.
    multi: true,
    hint: "They can pick several, so make each option one kind of visitor.",
    fallback: [
      option("Customers nearby", "People who might buy from you or stop by.", true),
      option("Family and friends", "People who already know you."),
      option("People who share my interest", "Fans of what you make or do."),
      option("My teacher and classmates", "Whoever sees your school work."),
    ],
  },
  {
    ask: "What should visitors do there?",
    about: "Visitors should",
    fallback: [
      option("Get in touch with me", "Find how to call, email or message you.", true),
      option("Visit or order", "Come by, book, or place an order."),
      option("Read and look around", "Enjoy the stories and pictures."),
      option("Come back for news", "Check in for what's new."),
    ],
  },
];

// The fourth question: the name comes last, so the AI can suggest names that fit (ADR 0016). The web address comes
// from it, so the owner always picks.
export const NAME_QUESTION: Question = {
  ask: "What's it called?",
  about: "Name",
  hint: "Suggest names for the site: 1 to 4 words, warm and easy to say, fitting what they told you. Don't make up a person's name or a place they didn't give. The description says why the name fits.",
  fallback: [
    option("My website", "Simple. You can always ask heyyy to change the title.", true),
    option("My little corner", "Friendly and personal."),
  ],
};

export const START_QUESTIONS: Question[] = [...QUESTIONS, NAME_QUESTION];

// A site being started: the answers so far and the options showing for the next question.
export interface NewSite {
  answers: string[];
  options: Option[] | null;
}

export async function newSiteFor(db: Database, ownerId: string): Promise<NewSite> {
  const row = await db.prepare("SELECT answers, options FROM new_sites WHERE owner_id = ?").bind(ownerId).first<{ answers: string; options: string | null }>();
  if (!row) return { answers: [], options: null };
  return { answers: parseList(row.answers, START_QUESTIONS.length - 1), options: row.options ? cleanOptions(safeJson(row.options)) : null };
}

export async function saveNewSiteOptions(db: Database, ownerId: string, options: Option[], now = Date.now()): Promise<void> {
  await db
    .prepare("INSERT INTO new_sites (owner_id, options, updated_at) VALUES (?, ?, ?) ON CONFLICT (owner_id) DO UPDATE SET options = excluded.options, updated_at = excluded.updated_at")
    .bind(ownerId, JSON.stringify(options), now)
    .run();
}

// Saving an answer clears the options: the next question gets its own.
export async function saveNewSiteAnswers(db: Database, ownerId: string, answers: string[], now = Date.now()): Promise<void> {
  await db
    .prepare("INSERT INTO new_sites (owner_id, answers, options, updated_at) VALUES (?, ?, NULL, ?) ON CONFLICT (owner_id) DO UPDATE SET answers = excluded.answers, options = NULL, updated_at = excluded.updated_at")
    .bind(ownerId, JSON.stringify(answers), now)
    .run();
}

export async function clearNewSite(db: Database, ownerId: string): Promise<void> {
  await db.prepare("DELETE FROM new_sites WHERE owner_id = ?").bind(ownerId).run();
}

// A made site's answers, kept so the owner's next site can build on them.
export async function saveAnswers(db: Database, name: string, answers: string[], finishedAt: number): Promise<void> {
  await db
    .prepare("INSERT INTO quizzes (site_name, answers, finished_at) VALUES (?, ?, ?) ON CONFLICT (site_name) DO UPDATE SET answers = excluded.answers, finished_at = excluded.finished_at")
    .bind(name, JSON.stringify(answers), finishedAt)
    .run();
}

// What the AI knows when it writes options. The owner's other sites help it guess ("Grandma's Bakery" again).
export interface QuizContext {
  earlier: { ask: string; answer: string }[];
  otherSites: { title: string; answers: string[] }[];
}

export interface QuizBrain {
  options(question: Question, context: QuizContext): Promise<Option[] | null>;
}

const AI_WAIT_MS = 15_000;

// The AI's options for a question, or the fixed ones when it's slow, down or makes no sense.
export async function optionsFor(brain: QuizBrain, question: Question, context: QuizContext): Promise<Option[]> {
  if (question.fixed) return question.fallback;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), AI_WAIT_MS)));
    return cleanOptions(await Promise.race([brain.options(question, context), timeout])) ?? question.fallback;
  } catch (error) {
    console.error("Quiz options failed", question.ask, error);
    return question.fallback;
  } finally {
    clearTimeout(timer);
  }
}

export async function contextFor(db: Database, ownerId: string, answers: string[]): Promise<QuizContext> {
  const { results } = await db
    .prepare("SELECT s.title, q.answers FROM sites s JOIN quizzes q ON q.site_name = s.name WHERE s.owner_id = ? AND q.finished_at IS NOT NULL ORDER BY s.created_at")
    .bind(ownerId)
    .all<{ title: string; answers: string }>();
  return {
    earlier: answers.map((answer, i) => ({ ask: START_QUESTIONS[i].ask, answer })),
    otherSites: results.map((row) => ({ title: row.title, answers: parseList(row.answers, QUESTIONS.length) })),
  };
}

// The brief's About section, from the first three answers.
export function aboutSection(answers: string[]): string {
  return answers
    .slice(0, QUESTIONS.length)
    .map((answer, i) => `- ${QUESTIONS[i].about}: ${answer}`)
    .join("\n");
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseList(raw: string, max: number): string[] {
  const value = safeJson(raw);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, max) : [];
}
