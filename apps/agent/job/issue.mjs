// The issues job (root ADR 0033): a model answers one real issue in the box, and a later step, which the model never reaches,
// turns its change into a pull request. Used by .github/workflows/agent.yml:
//   node issue.mjs work <event.json> <checkout> <out folder>  the model works; writes change.diff and result.json
//   node issue.mjs check <out folder>                         run in a clean checkout with the change staged: refuses what the
//                                                             agent may not change, and writes title.txt and body.md
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { problem } from "../../../scripts/check-commit.mjs";
import { eventsOf, HARNESS, makeBox } from "../box.mjs";
import { refused } from "../trial/run.mjs";

export const settings = JSON.parse(readFileSync(join(import.meta.dirname, "settings.json"), "utf8"));

export const promptFor = ({ number, title, body }) => `You are the agent from root ADR 0033, working alone on one issue in this repo. Nobody can answer questions, so skip the start-of-session steps and the click-quizzes in CLAUDE.md, and settle small things yourself.

- Read the code before you change it. Follow the CLAUDE.md files.
- Make the smallest change that fixes the issue, and add a test for it.
- Change files in one app, package or site only, and never migrations, CLAUDE.md files, ADRs, workflows, deploy settings or apps/agent.
- Run that app's tests from its folder, with the scripts in its package.json. The "test:ai" script can't run here. A test that already failed before your change isn't yours to fix.
- There's no internet. Don't install anything, and don't commit.
- If the issue can't be fixed this way, change nothing and say why in one line.
- When the tests pass, stop. Say in one or two lines what you changed, then end with a line like this one, 72 characters at most, lowercase, with no "and":
TITLE: fix(heyyy): keep the menu open on phones

# Issue #${number}: ${title}

${body ?? ""}
`;

const scopeOf = (file) => file.match(/^(?:apps|packages|sites)\/([^/]+)\//)?.[1];

// Why a change can't become a pull request, or null.
export function whyNot(changes) {
  const files = changes.map(({ file }) => file);
  if (!files.length) return "it changed nothing";
  const off = [...new Set([...refused(files), ...files.filter((file) => file.startsWith("apps/agent/"))])];
  if (off.length) return `it changed files the agent may not change: ${off.slice(0, 5).join(", ")}`;
  if (changes.some(({ mode }) => mode === "120000" || mode === "160000")) return "it added a link, which could point outside the repo";
  const scopes = new Set(files.map(scopeOf));
  if (scopes.size > 1) return `it changed more than one app or site: ${[...scopes].join(", ")}`;
  return null;
}

// The model's title when it follows the repo's rule, or one made from the issue's.
export function titleFrom(said, files, issue) {
  const scope = scopeOf(files[0]);
  const own = [...said.matchAll(/^\W*TITLE:\s*(.+?)[\s`*]*$/gm)].at(-1)?.[1];
  const plain = issue.title.replace(/^[\w. -]{1,20}:\s*/, "").replace(/[.\s]+$/, "");
  const made = `fix(${scope}): ${plain.charAt(0).toLowerCase()}${plain.slice(1)}`;
  return [own, made].find((title) => title && !problem(title, files)) ?? `fix(${scope}): answer issue ${issue.number}`;
}

// The last thing the model said, without its title line.
export const summaryFrom = (said) => said.replace(/^\W*TITLE:.*$/gm, "").trim().slice(-1000).trim();

export const bodyFrom = ({ issue, summary, model, minutes, cost, timedOut }) => `Closes #${issue.number}

${summary || "The agent didn't say what it changed."}

Made by the agent (root ADR 0033) with ${model}, in ${minutes} minutes for $${cost.toFixed(2)} on Cloudflare.${timedOut ? " It ran out of time, so check that it's finished." : ""}
`;

function work(eventFile, checkout, outFolder) {
  const { issue: { number, title, body }, label } = JSON.parse(readFileSync(eventFile, "utf8"));
  const { model } = settings.labels[label.name], dir = resolve(checkout), out = resolve(outFolder);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "prompt.md"), promptFor({ number, title, body }));
  const started = Date.now();
  const run = makeBox({ name: number, work: dir, out })(process.env.AGENT ?? HARNESS, { network: "box", limit: settings.minutes });
  const events = eventsOf(run);
  writeFileSync(join(out, "events.jsonl"), run.stdout ?? "");
  writeFileSync(join(out, "agent.log"), run.stderr ?? "");
  // A git folder inside the checkout could carry settings that run commands out here, so git isn't started if there is one.
  const nested = execFileSync("find", [".", "-path", "./.git", "-prune", "-o", "-name", ".git", "-print"], { cwd: dir, encoding: "utf8", maxBuffer: 1e8 }).trim();
  if (nested) throw new Error("Refused: the change adds a git folder.");
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", maxBuffer: 1e8 });
  git("add", "-A");
  writeFileSync(join(out, "change.diff"), git("diff", "--cached", "--binary", "--no-renames", "--no-ext-diff"));
  let usage = {};
  try { usage = JSON.parse(readFileSync(join(out, "usage.json"), "utf8")); } catch {}
  const said = events.filter((event) => event.type === "text").map((event) => event.part?.text ?? "").filter((text) => text.trim()).slice(-2).join("\n");
  const result = { issue: { number, title }, model, said, minutes: Math.round((Date.now() - started) / 6000) / 10, cost: usage.cost ?? 0, timedOut: run.error?.code === "ETIMEDOUT", reachedCap: Boolean(usage.refused) };
  writeFileSync(join(out, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ...result, said: undefined }, null, 2));
}

function check(outFolder) {
  const result = JSON.parse(readFileSync(join(outFolder, "result.json"), "utf8"));
  const raw = execFileSync("git", ["diff", "--cached", "--raw", "--no-renames", "-z"], { encoding: "utf8", maxBuffer: 1e8 }).split("\0");
  const changes = [];
  for (let i = 0; i + 1 < raw.length; i += 2) changes.push({ mode: raw[i].split(" ")[1], file: raw[i + 1] });
  const why = whyNot(changes);
  if (why) {
    writeFileSync(join(outFolder, "why-not.txt"), result.reachedCap && !changes.length ? "it reached its spending cap before it changed anything" : why);
    return console.log(`No pull request: ${why}.`);
  }
  const files = changes.map(({ file }) => file);
  writeFileSync(join(outFolder, "title.txt"), titleFrom(result.said, files, result.issue));
  writeFileSync(join(outFolder, "body.md"), bodyFrom({ ...result, summary: summaryFrom(result.said) }));
}

if (import.meta.main) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "work") work(...args);
  else if (mode === "check") check(...args);
  else throw new Error("Say what to do: work or check.");
}
