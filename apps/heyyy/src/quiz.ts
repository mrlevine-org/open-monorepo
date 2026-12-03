// The start quiz (#169, ADRs 0011 and 0014): three fixed questions, one per screen. The AI writes the options from
// the site's name, the owner's other sites and earlier answers; the answers become the brief's About section.
// Answering doesn't count toward the cap: these aren't requests.
import type { Database } from "./auth.ts";
import { agents } from "./boilerplate.ts";
import type { SiteRepos } from "./build.ts";
import type { EditBox } from "./change.ts";
import { cleanOptions, type Option } from "./click-quiz.ts";
import { gitPassword } from "./sites.ts";

export const MAX_ANSWER = 200;

// The request heyyy makes for the owner when the quiz is done (#170). The AI reads the brief on every request, so
// this is enough. The owner sees it as "You asked". Caps (#132) don't count it: the owner didn't ask.
export const FIRST_DRAFT = "Write my site's first draft from my answers: a home page that says what it's for, who it's for, and what visitors should do there.";

export interface Question {
  ask: string;
  // How the answer reads in the brief's About section.
  about: string;
  // Used when the AI can't answer, so the quiz never blocks a new site.
  fallback: Option[];
}

const option = (label: string, description: string, recommended = false): Option => ({ label, description, recommended });

export const QUESTIONS: Question[] = [
  {
    ask: "What's your site for?",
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

export interface QuizState {
  answers: string[];
  options: Option[] | null;
  finished: boolean;
}

export async function quizFor(db: Database, name: string): Promise<QuizState> {
  const row = await db.prepare("SELECT answers, options, finished_at FROM quizzes WHERE site_name = ?").bind(name).first<{ answers: string; options: string | null; finished_at: number | null }>();
  if (!row) return { answers: [], options: null, finished: false };
  return { answers: parseList(row.answers), options: row.options ? cleanOptions(safeJson(row.options)) : null, finished: row.finished_at !== null };
}

export async function saveOptions(db: Database, name: string, options: Option[]): Promise<void> {
  await db
    .prepare("INSERT INTO quizzes (site_name, options) VALUES (?, ?) ON CONFLICT (site_name) DO UPDATE SET options = excluded.options")
    .bind(name, JSON.stringify(options))
    .run();
}

// Saving an answer clears the options: the next question gets its own.
export async function saveAnswers(db: Database, name: string, answers: string[], finishedAt: number | null = null): Promise<void> {
  await db
    .prepare("INSERT INTO quizzes (site_name, answers, options, finished_at) VALUES (?, ?, NULL, ?) ON CONFLICT (site_name) DO UPDATE SET answers = excluded.answers, options = NULL, finished_at = excluded.finished_at")
    .bind(name, JSON.stringify(answers), finishedAt)
    .run();
}

// What the AI knows when it writes options. The owner's other sites help it guess ("Grandma's Bakery" again).
export interface QuizContext {
  title: string;
  earlier: { ask: string; answer: string }[];
  otherSites: { title: string; answers: string[] }[];
}

export interface QuizBrain {
  options(question: Question, context: QuizContext): Promise<Option[] | null>;
}

const AI_WAIT_MS = 15_000;

// The AI's options for a question, or the fixed ones when it's slow, down or makes no sense.
export async function optionsFor(brain: QuizBrain, question: Question, context: QuizContext): Promise<Option[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), AI_WAIT_MS)));
    return cleanOptions(await Promise.race([brain.options(question, context), timeout])) ?? question.fallback;
  } catch (error) {
    console.error("Quiz options failed", context.title, error);
    return question.fallback;
  } finally {
    clearTimeout(timer);
  }
}

export async function contextFor(db: Database, ownerId: string, name: string, title: string, answers: string[]): Promise<QuizContext> {
  const { results } = await db
    .prepare("SELECT s.title, q.answers FROM sites s JOIN quizzes q ON q.site_name = s.name WHERE s.owner_id = ? AND s.name <> ? AND q.finished_at IS NOT NULL")
    .bind(ownerId, name)
    .all<{ title: string; answers: string }>();
  return {
    title,
    earlier: answers.map((answer, i) => ({ ask: QUESTIONS[i].ask, answer })),
    otherSites: results.map((row) => ({ title: row.title, answers: parseList(row.answers) })),
  };
}

export function aboutSection(answers: string[]): string {
  return answers.map((answer, i) => `- ${QUESTIONS[i].about}: ${answer}`).join("\n");
}

// Puts the About section into the brief's AGENTS.md, keeping every other section as it is.
export function withAbout(brief: string, about: string): string {
  const section = `## About\n\n${about}\n`;
  if (/^## About\n/m.test(brief)) return brief.replace(/^## About\n[\s\S]*?(?=^## |(?![\s\S]))/m, `${section}\n`).replace(/\n+$/, "\n");
  const firstSection = brief.search(/^## /m);
  if (firstSection === -1) return `${brief.replace(/\n+$/, "")}\n\n${section}`;
  return `${brief.slice(0, firstSection)}${section}\n${brief.slice(firstSection)}`;
}

const SOURCE = "/workspace/site";
const TOKEN_TTL_SECONDS = 300;

// Commits the answers to the site's AGENTS.md. Sites made before the brief existed (potato) get the whole file.
// Hugo never publishes AGENTS.md, so nothing needs to go live.
export async function writeBrief(repos: SiteRepos, box: EditBox, name: string, title: string, answers: string[]): Promise<boolean> {
  try {
    const repo = await repos.get(name);
    const { remote } = await repo.info();
    const password = gitPassword((await repo.createToken("write", TOKEN_TTL_SECONDS)).plaintext);
    await box.run(["rm", "-rf", SOURCE], "/workspace");
    await box.clone(remote, password, SOURCE);
    const current = await box.run(["cat", `${SOURCE}/AGENTS.md`], SOURCE);
    const brief = current.exitCode === 0 && current.stdout.trim() ? current.stdout : agents(title);
    await box.write(`${SOURCE}/AGENTS.md`, withAbout(brief, aboutSection(answers)));
    const claude = await box.run(["cat", `${SOURCE}/CLAUDE.md`], SOURCE);
    if (claude.exitCode !== 0) await box.write(`${SOURCE}/CLAUDE.md`, "@AGENTS.md\n");
    for (const argv of [
      ["git", "add", "AGENTS.md", "CLAUDE.md"],
      ["git", "-c", "user.name=heyyy", "-c", "user.email=sites@heyyy.website", "commit", "--quiet", "-m", "docs: write what the site is for"],
    ] as [string, ...string[]][]) {
      const result = await box.run(argv, SOURCE);
      if (result.exitCode !== 0) {
        console.error("Brief failed", name, argv.join(" "), result.stderr);
        return false;
      }
    }
    await box.push(remote, password, SOURCE);
    return true;
  } catch (error) {
    console.error("Brief failed", name, error);
    return false;
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseList(raw: string): string[] {
  const value = safeJson(raw);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, QUESTIONS.length) : [];
}
