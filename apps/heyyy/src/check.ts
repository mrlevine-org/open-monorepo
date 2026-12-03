// The accessibility check (#141, ADR 0006): runs check/check.mjs in the Sandbox on a build's output,
// which checks every page against WCAG 2.1 AA with axe-core in headless Chromium.
import { OUTPUT, type BuildBox } from "./build.ts";

export interface Violation {
  page: string;
  rule: string;
  impact: string | null;
  help: string;
  nodes: number;
  example: string;
  summary: string;
}

export type CheckResult =
  | { ok: true; pages: number; checked: number; violations: Violation[] }
  | { ok: false; reason: string; log: string };

const CHECKER = "/opt/heyyy-check";
const LOG_TAIL = 2000;

export async function checkSite(box: BuildBox, name: string): Promise<CheckResult> {
  const run = await box.run(["node", `${CHECKER}/check.mjs`, OUTPUT, `https://${name}.heyyy.website/`], CHECKER);
  const log = `${run.stdout}\n${run.stderr}`.trim();
  if (run.exitCode !== 0) return { ok: false, reason: "heyyy couldn't run the accessibility check.", log: tail(log) };
  const parsed = parse(run.stdout.trim().split("\n").pop() ?? "");
  if (!parsed) return { ok: false, reason: "heyyy couldn't read the accessibility check's result.", log: tail(log) };
  return { ok: true, ...parsed };
}

function parse(line: string): { pages: number; checked: number; violations: Violation[] } | null {
  try {
    const value = JSON.parse(line) as { pages?: unknown; checked?: unknown; violations?: unknown };
    if (typeof value.pages !== "number" || typeof value.checked !== "number" || !Array.isArray(value.violations)) return null;
    const violations = value.violations.filter(
      (v): v is Violation => !!v && typeof v === "object" && typeof v.page === "string" && typeof v.rule === "string" && typeof v.help === "string",
    );
    return { pages: value.pages, checked: value.checked, violations };
  } catch {
    return null;
  }
}

function tail(text: string): string {
  return text.length > LOG_TAIL ? text.slice(-LOG_TAIL) : text;
}
