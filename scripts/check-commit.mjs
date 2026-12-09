// Checks commits and pull requests against the rule in CLAUDE.md (Commits and Merges): one change per commit.
// Used by the commit-msg hook (.githooks/commit-msg) and by GitHub (.github/workflows/commits.yml), so both check the same way.
//   node scripts/check-commit.mjs <file>         a commit being made: git hands the hook its message file; files are the staged ones
//   node scripts/check-commit.mjs --commit <sha> a commit already made
//   node scripts/check-commit.mjs --pull-request a pull request, read from env: TITLE, BODY, BASE and HEAD (commit shas)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const TYPES = ["feat", "fix", "docs", "refactor", "test", "chore"];
const MAX = 72;
const HEADER = new RegExp(`^(${TYPES.join("|")})(?:\\(([a-z0-9-]+)\\))?!?: (.+)$`);
// Files any scope may change: npm keeps one lockfile for the whole repo.
const SHARED = new Set(["package-lock.json"]);
const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/gi;
// AI attribution lines: a Co-authored-by trailer naming Claude or Anthropic, or Claude Code's "Generated with" line (#12, #368).
const ATTRIBUTION = /^\s*co-authored-by:.*(claude|anthropic)|generated with \[?claude|noreply@anthropic\.com/im;

// The problem with any text (a commit message or a pull request description) that credits an AI, or null.
export function attributionProblem(text) {
  return ATTRIBUTION.test(text ?? "") ? "It credits an AI (a Co-authored-by or Generated with line). Remove it: this repo never carries AI attribution." : null;
}

// The problem with a commit message (or pull request title) and the files it changes, or null when it follows the rule.
export function problem(message, files = []) {
  const credit = attributionProblem(message);
  if (credit) return credit;
  const header = message.split("\n")[0].trim();
  // Git writes these itself. They never reach main, since main gets one squashed commit per pull request.
  if (/^(Merge |Revert ")/.test(header)) return null;
  if (header.length > MAX) return `It's ${header.length} characters; the most is ${MAX}.`;
  const match = header.match(HEADER);
  if (!match) return `It should look like type(scope): summary, with a type from: ${TYPES.join(", ")}.`;
  const [, , scope, summary] = match;
  if (/^[A-Z]/.test(summary)) return "The summary should start with a lowercase letter.";
  if (summary.endsWith(".")) return "The summary shouldn't end with a period.";
  if (/\band\b|&/i.test(summary)) return "A summary with 'and' is two changes. Split it into two commits.";
  const outside = files.filter((file) => !SHARED.has(file) && !inScope(file, scope));
  if (outside.length) {
    const allowed = scope ? `apps/${scope}/, packages/${scope}/ or sites/${scope}/` : "files outside apps/, packages/ and sites/";
    const listed = outside.slice(0, 5).join(", ") + (outside.length > 5 ? ", ..." : "");
    return `With ${scope ? `scope (${scope})` : "no scope"} it may only change ${allowed}, but it changes ${listed}. Split it, or fix the scope.`;
  }
  return null;
}

function inScope(file, scope) {
  if (!scope) return !/^(apps|packages|sites)\//.test(file);
  return ["apps", "packages", "sites"].some((folder) => file.startsWith(`${folder}/${scope}/`));
}

// The problem with a pull request's description, or null when it closes exactly one issue.
export function issueProblem(body) {
  const issues = new Set([...(body ?? "").matchAll(CLOSES)].map((found) => `#${found[1]}`));
  if (issues.size === 1) return null;
  if (issues.size === 0) return "It should close one issue: add a line like 'Closes #12' to its description.";
  return `It closes ${issues.size} issues (${[...issues].join(", ")}). Make one pull request per issue.`;
}

// --no-renames lists a moved file at both its old and new path, so a move across scopes is caught.
function changed(...args) {
  return execFileSync("git", [...args, "--name-only", "--no-renames"], { encoding: "utf8" }).split("\n").filter(Boolean);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, value] = process.argv.slice(2);
  let message, found;
  if (mode === "--pull-request") {
    const { TITLE = "", BODY = "", BASE, HEAD } = process.env;
    message = TITLE;
    found = problem(TITLE, changed("diff", `${BASE}...${HEAD}`)) ?? attributionProblem(BODY) ?? issueProblem(BODY);
  } else if (mode === "--commit") {
    message = execFileSync("git", ["log", "-1", "--format=%B", value], { encoding: "utf8" });
    found = problem(message, changed("diff-tree", "--root", "--no-commit-id", "-r", value));
  } else {
    // While amending, only the newly staged files are seen; GitHub checks the whole commit.
    message = readFileSync(mode, "utf8");
    found = problem(message, changed("diff", "--cached"));
  }
  if (found) {
    console.error(`Refused: "${message.split("\n")[0].trim()}"`);
    console.error(found);
    console.error("Example: feat(mytextmate): add MORE reply to capped lists");
    process.exit(1);
  }
}
