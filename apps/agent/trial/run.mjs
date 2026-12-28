// One try: a model answers one finished issue, in the box, starting from the code as it was before the real fix. Then the
// fix's own tests, which the model never sees, say if it worked. Usage: run.mjs <issue> <model> <checkout> <out folder>
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const here = import.meta.dirname;
const MINUTES = 30; // ADR 0033
const ALLOWED = /^(apps|packages|sites)\//;
const NEVER = /(^|\/)(migrations\/|CLAUDE\.md$|adr\/|wrangler\.jsonc$|\.github\/)|^package-lock\.json$/;
const SUITES = {
  "apps/mytextmate": ["npm run check", ...["digest", "connect", "interpreter", "copies", "report"].map((name) => `npm run test:${name}`)],
  "apps/heyyy": ["npm run check", 'node --test "test/*.test.ts"'],
};

export const passes = (log) => new Set([...log.matchAll(/^(?:pass  |✔ )(.*?)(?: \([\d.]+ms\))?$/gm)].map((match) => match[1]));
export const refused = (files) => files.filter((file) => !ALLOWED.test(file) || NEVER.test(file));
export const judge = ({ before, after, proves, checkBefore, checkAfter }) => {
  const missing = proves.filter((name) => !after.has(name));
  const broke = [...before].filter((name) => !after.has(name));
  if (checkBefore === 0 && checkAfter !== 0) broke.push("the type check");
  return { fixed: missing.length === 0, missing, broke };
};
export const promptFor = (number, issue) => `You are the agent from root ADR 0033, working alone on one issue in this repo. Nobody can answer questions, so skip the start-of-session steps and the click-quizzes in CLAUDE.md, and settle small things yourself.

- Read the code before you change it. Follow the CLAUDE.md files.
- Make the smallest change that fixes the issue, and add a test for it.
- Change only files in apps/, packages/ and sites/, and never migrations, CLAUDE.md files, ADRs, workflows or deploy settings.
- Run the app's tests from its folder, ${issue.app}, with the scripts in its package.json. The "test:ai" script can't run here. A test that already failed before your change isn't yours to fix.
- There's no internet. Don't install anything, and don't commit.
- When the tests pass, stop and say in one or two lines what you changed.

# Issue #${number}: ${issue.title}

${issue.body}
`;

if (import.meta.main) {
  const [number, name, workArg, outArg] = process.argv.slice(2);
  const { issues, models } = JSON.parse(readFileSync(join(here, "trial.json"), "utf8"));
  const issue = issues[number], model = models[name], work = resolve(workArg), out = resolve(outArg);
  if (!issue || !model) throw new Error("Unknown issue or model.");
  mkdirSync(out, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: work, encoding: "utf8", maxBuffer: 1e8 });
  // BOX=none runs without Docker, for trying this script itself.
  const box = (command, { network = "none", folder = "", limit = 10 } = {}) => {
    const cwd = join(work, folder);
    const options = { encoding: "utf8", maxBuffer: 1e9, timeout: limit * 60_000, killSignal: "SIGKILL" };
    if (process.env.BOX === "none") return spawnSync("sh", ["-c", command], { ...options, cwd });
    const id = `box-${number}-${Date.now()}`;
    const run = spawnSync("docker", ["run", "--rm", "--name", id, "--network", network, "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "6g", "--pids-limit", "1000",
      "-u", `${process.getuid()}:${process.getgid()}`, "-e", "HOME=/tmp", "-e", "OPENCODE_CONFIG=/agent/opencode.json", "-e", "OPENCODE_DISABLE_MODELS_FETCH=1", "-e", "OPENCODE_DISABLE_AUTOUPDATE=1",
      "-v", `${work}:/work`, "-v", `${resolve(here, "..")}:/agent:ro`, "-v", `${out}/prompt.md:/prompt.md:ro`, "-w", join("/work", folder), "agent-box", "sh", "-c", command], options);
    spawnSync("docker", ["kill", id], { stdio: "ignore" });
    return run;
  };
  const tests = (label) => {
    const kept = Object.fromEntries(issue.tests.map((file) => [file, readFileSync(join(work, issue.app, file), "utf8")]));
    for (const file of issue.tests) writeFileSync(join(work, issue.app, file), readFileSync(join(process.env.FIX, issue.app, file), "utf8"));
    let log = "", check = 0;
    for (const suite of SUITES[issue.app]) {
      const run = box(suite, { folder: issue.app });
      log += `\n## ${suite}: ${run.status}\n${run.stdout}${run.stderr}`;
      if (suite === "npm run check") check = run.status;
    }
    for (const [file, text] of Object.entries(kept)) writeFileSync(join(work, issue.app, file), text);
    writeFileSync(join(out, `tests-${label}.log`), log);
    return { names: passes(log), check };
  };

  writeFileSync(join(out, "prompt.md"), promptFor(number, issue));
  const before = tests("before");
  if (issue.proves.some((test) => before.names.has(test)) || !before.names.size) throw new Error("The issue's tests should fail before the fix.");

  const started = Date.now();
  const agent = box(process.env.AGENT ?? 'opencode run --format json --auto "$(cat /prompt.md)"', { network: "box", limit: MINUTES });
  const minutes = (Date.now() - started) / 60_000;
  writeFileSync(join(out, "events.jsonl"), agent.stdout ?? "");
  writeFileSync(join(out, "agent.log"), agent.stderr ?? "");
  const events = (agent.stdout ?? "").split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });

  git("add", "-A");
  const files = git("diff", "--cached", "--name-only").split("\n").filter(Boolean);
  writeFileSync(join(out, "change.diff"), git("diff", "--cached"));
  const after = tests("after");
  let usage = {};
  try { usage = JSON.parse(readFileSync(join(out, "usage.json"), "utf8")); } catch {}
  const verdict = judge({ before: before.names, after: after.names, proves: issue.proves, checkBefore: before.check, checkAfter: after.check });
  const result = {
    issue: Number(number), model: name, fits: model.fits, ...verdict, files, refused: refused(files),
    finished: agent.status === 0, timedOut: agent.error?.code === "ETIMEDOUT", minutes: Math.round(minutes * 10) / 10,
    steps: events.filter((event) => event.type === "step_finish").length, toolErrors: events.filter((event) => event.part?.state?.status === "error").length, usage,
  };
  result.passed = verdict.fixed && !verdict.broke.length && !result.refused.length;
  writeFileSync(join(out, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}
