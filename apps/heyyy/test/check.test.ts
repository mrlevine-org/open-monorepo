import assert from "node:assert/strict";
import { test } from "node:test";
import type { BuildBox } from "../src/build.ts";
import { checkSite } from "../src/check.ts";

// A Sandbox whose checker prints `stdout` and exits with `exitCode`; remembers the command.
function checkerBox(stdout: string, exitCode = 0) {
  const ran: string[] = [];
  const box: BuildBox = {
    clone: async () => {},
    run: async (argv, cwd) => {
      ran.push(`${cwd}: ${argv.join(" ")}`);
      return { exitCode, stdout, stderr: exitCode ? "Error: browser crashed" : "" };
    },
    list: async () => [],
    read: async () => {
      throw new Error("unused");
    },
  };
  return { box, ran };
}

const violation = { page: "/", rule: "color-contrast", impact: "serious", help: "Elements must meet minimum color contrast ratio thresholds", nodes: 2, example: "p.faint", summary: "Fix any of the following" };

test("the check runs the checker on the build's output, for the site's own address", async () => {
  const { box, ran } = checkerBox(JSON.stringify({ pages: 2, checked: 2, violations: [] }));
  assert.deepEqual(await checkSite(box, "potato"), { ok: true, pages: 2, checked: 2, violations: [] });
  assert.deepEqual(ran, ["/opt/heyyy-check: node /opt/heyyy-check/check.mjs /workspace/public https://potato.heyyy.website/"]);
});

test("violations come back as the checker reported them, ignoring malformed ones", async () => {
  const { box } = checkerBox(`some warning\n${JSON.stringify({ pages: 1, checked: 1, violations: [violation, { nope: true }] })}\n`);
  const result = await checkSite(box, "potato");
  assert.deepEqual(result, { ok: true, pages: 1, checked: 1, violations: [violation] });
});

test("a checker that crashes or prints nonsense is reported, not mistaken for a pass", async () => {
  const crashed = await checkSite(checkerBox("", 1).box, "potato");
  assert.equal(crashed.ok, false);
  assert.match(crashed.ok ? "" : crashed.log, /browser crashed/);
  const garbled = await checkSite(checkerBox("not json").box, "potato");
  assert.deepEqual(garbled.ok, false);
});
