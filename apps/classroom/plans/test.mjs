import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./plans.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "plans-"));
const calendar = join(dir, "calendar.html");
const content = join(dir, "content");
const out = join(dir, "out");
mkdirSync(join(content, "courses", "computer-science-principles"), { recursive: true });
mkdirSync(join(content, "courses", "computer-science-discoveries"), { recursive: true });

writeFileSync(
  join(content, "courses", "computer-science-principles", "build-game.md"),
  `---
title: "Project: Build a Game"
goal: "Plan and build a game."
---

## Today's Objectives
- This bullet should not be used.
`,
);
writeFileSync(
  join(content, "courses", "computer-science-discoveries", "input-output.md"),
  `---
title: "Input & Output"
summary: Not a goal, since this lesson lists no standards.
---

## Today's Objectives
- Read user input.
- Show output on screen.
`,
);
writeFileSync(
  join(content, "courses", "computer-science-discoveries", "binary-bits.md"),
  `---
title: "Binary & <Bits>"
---
`,
);

writeFileSync(
  join(content, "courses", "computer-science-discoveries", "new-style.md"),
  `---
title: New Style
summary: Trace a loop, and describe where it exits.
standards: [AAP-2.K.1, 3A-AP-15]
---
`,
);

const entry = (title, course, href) =>
  `<div class=archive-entry><h3 class="archive-entry-title entry-hint-parent">${title}</h3><div class=entry-content>${course}</div>` +
  (href ? `<a class=entry-link href=${href}></a></div>` : `<div class=entry-link></div></div>`);
const day = (id, entries) =>
  `<div class=archive-month id=${id}><h3 class=archive-month-header>day</h3><div class=archive-posts>${entries.join("")}</div></div>`;

const project = "https://www.mrlevine.com/courses/computer-science-principles/build-game/";
writeFileSync(
  calendar,
  `<!doctype html><html><body>
<div id=2027-01-04 class=archive-month>Quarter 1 Week 1</div>
${day(
  "mon-2027-01-04",
  [
    entry("Project: Build a Game (Day 1)", "AP Computer Science Principles", `${project}#day-1`),
    entry("Input &amp; Output", "Computer Fundamentals", "https://www.mrlevine.com/courses/computer-science-discoveries/input-output/"),
  ],
)}
${day("2027-01-05", [entry("Snow Day", "No School", "https://www.mrlevine.com/calendar/#2027-01-05")])}
${day("2027-01-06", [
  entry("Project: Build a Game (Day 2)", "AP Computer Science Principles", `${project}#day-2`),
  entry("New Style", "Computer Fundamentals", "https://www.mrlevine.com/courses/computer-science-discoveries/new-style/"),
])}
${day("2027-01-07", [entry("Project: Build a Game (Day 3)", "AP Computer Science Principles", `${project}#day-3`)])}
${day(
  "2027-01-08",
  [
    entry(
      "Binary &amp; &lt;Bits&gt;",
      "Computer Fundamentals",
      "https://www.mrlevine.com/courses/computer-science-discoveries/binary-bits/",
    ),
  ],
)}
${day("2027-03-01", [entry("Later", "A Course Later On", "https://www.mrlevine.com/courses/later/later/")])}
</body></html>`,
);

const run = (...args) =>
  spawnSync(process.execPath, [script, "--calendar", calendar, "--content", content, ...args], {
    encoding: "utf8",
  });

try {
  const result = run("--from", "2027-01-04", "--to", "2027-01-08", "--out", out);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    readdirSync(out).sort(),
    ["2027-01-04-ap-computer-science-principles.html", "2027-01-04-computer-fundamentals.html"],
    "one HTML file per course and week, with course names from the calendar",
  );

  const csp = readFileSync(join(out, "2027-01-04-ap-computer-science-principles.html"), "utf8");
  assert.match(csp, /Build a Game \(Day 1 of 3\):/, "Monday's mon- id is read");
  assert.match(csp, /Plan and build a game\./, "goal comes before the bullets");
  assert.doesNotMatch(csp, /This bullet should not be used/);
  assert.match(csp, /Continue Build a Game \(Day 2 of 3\)/);
  assert.match(csp, /Finish, test and submit Build a Game \(Day 3 of 3\)/);
  assert.match(csp, /<b>No School: Snow Day<\/b>/, "event-only day shows its event");
  assert.match(csp, /Projects- Rubric/, "a multi-day project picks project options");

  const cf = readFileSync(join(out, "2027-01-04-computer-fundamentals.html"), "utf8");
  assert.match(cf, /Read user input\./);
  assert.match(cf, /Show output on screen\./);
  assert.match(cf, /Complete Binary &amp; &lt;Bits&gt;\./, "title with & and < is escaped");

  assert.match(cf, /Trace a loop, and describe where it exits\./, "a new lesson's summary is its goal");
  assert.doesNotMatch(cf, /Not a goal/);

  const onlyCf = join(dir, "only-cf");
  const filtered = run("--from", "2027-01-04", "--to", "2027-01-08", "--out", onlyCf, "--courses", "Computer Fundamentals");
  assert.equal(filtered.status, 0, filtered.stderr);
  assert.deepEqual(readdirSync(onlyCf), ["2027-01-04-computer-fundamentals.html"]);

  const empty = run("--from", "2030-01-07", "--to", "2030-01-11", "--out", join(dir, "empty"));
  assert.notEqual(empty.status, 0);
  assert.match(empty.stderr, /no days/i);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
