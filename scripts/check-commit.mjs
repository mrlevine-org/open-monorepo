// Checks a commit message or pull request title against the rule in CLAUDE.md (Commits and Merges).
// Used by the commit-msg hook (.githooks/commit-msg) and by GitHub (.github/workflows/commits.yml), so both check the same way.
//   node scripts/check-commit.mjs <file>        a commit message file (what git hands the hook)
//   node scripts/check-commit.mjs --text "..."  a title or subject line
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const TYPES = ["feat", "fix", "docs", "refactor", "test", "chore"];
const MAX = 72;
const HEADER = new RegExp(`^(${TYPES.join("|")})(\\([a-z0-9-]+\\))?!?: (.+)$`);

// The problem with a message's first line, or null when it follows the rule.
export function problem(message) {
  const header = message.split("\n")[0].trim();
  // Git writes these itself. They never reach main, since main gets one squashed commit per pull request.
  if (/^(Merge |Revert ")/.test(header)) return null;
  if (header.length > MAX) return `It's ${header.length} characters; the most is ${MAX}.`;
  const match = header.match(HEADER);
  if (!match) return `It should look like type(scope): summary, with a type from: ${TYPES.join(", ")}.`;
  const summary = match[3];
  if (/^[A-Z]/.test(summary)) return "The summary should start with a lowercase letter.";
  if (summary.endsWith(".")) return "The summary shouldn't end with a period.";
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [flag, value] = process.argv.slice(2);
  const message = flag === "--text" ? value ?? "" : readFileSync(flag, "utf8");
  const found = problem(message);
  if (found) {
    console.error(`Commit message refused: "${message.split("\n")[0].trim()}"`);
    console.error(found);
    console.error("Example: feat(mytextmate): add MORE reply to capped lists");
    process.exit(1);
  }
}
