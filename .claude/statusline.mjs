// Claude Code's status line: the roadmap's Now items, read from the GitHub Project "Mr. Levine's roadmap"
// (github.com/orgs/mrlevine-org/projects/1). An issue with a checklist gets a bar and its next unticked step.
// It never waits on GitHub: it prints the saved copy, and refreshes it in the background when it's 5 minutes old.
import { spawn } from "node:child_process";
import { readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const cache = join(homedir(), ".cache", "mrlevine-roadmap.json");
const deadline = { name: "Jan 4", date: "2027-01-04" }; // the Q3 MVPs (root ADRs 0008 and 0010)

if (process.argv[2] === "refresh") {
  const out = spawn("gh", ["project", "item-list", "1", "--owner", "mrlevine-org", "--format", "json", "--limit", "300"]);
  let json = "";
  out.stdout.on("data", (chunk) => (json += chunk));
  out.on("close", (code) => {
    if (code !== 0) return;
    mkdirSync(join(homedir(), ".cache"), { recursive: true });
    writeFileSync(cache, json);
  });
} else {
  let age = Infinity;
  try { age = Date.now() - statSync(cache).mtimeMs; } catch {}
  if (age > 5 * 60 * 1000) spawn(process.execPath, [process.argv[1], "refresh"], { detached: true, stdio: "ignore" }).unref();
  let items = [];
  try { items = JSON.parse(readFileSync(cache, "utf8")).items.filter((item) => item.status !== "Done"); } catch {}
  if (!items.length) {
    console.log("Roadmap loading…");
  } else {
    // A Now issue named in another Now issue's checklist is one of its steps, so it shows only there.
    const now = items.filter((item) => item.tier === "Now");
    const steps = new Set(now.flatMap((item) => [...(item.content?.body ?? "").matchAll(/^- \[[ xX]\] .*$/gm)].flatMap((box) => [...box[0].matchAll(/#(\d+)/g)].map((ref) => Number(ref[1])))));
    for (const item of now.filter((item) => !steps.has(item.content?.number))) {
      const body = item.content?.body ?? "";
      const boxes = [...body.matchAll(/^- \[([ xX])\] (.*)$/gm)];
      const done = boxes.filter((box) => box[1] !== " ").length;
      const next = boxes.find((box) => box[1] === " ")?.[2].replace(/ \(#.*\)$/, "");
      const title = `${item.title} #${item.content?.number}`;
      if (!boxes.length) { console.log(`▶ ${title}`); continue; }
      const width = Math.min(boxes.length, 10);
      const filled = Math.round((done / boxes.length) * width);
      console.log(`▶ ${title} ${"▓".repeat(filled)}${"░".repeat(width - filled)} ${done}/${boxes.length}${next ? ` · next: ${next}` : " · waiting"}`);
    }
    const days = Math.ceil((Date.parse(`${deadline.date}T00:00:00-05:00`) - Date.now()) / 86400000);
    const count = (tier) => items.filter((item) => item.tier === tier).length;
    console.log(`${days} days to ${deadline.name} · Next ${count("Next")} · Later ${count("Later")}`);
  }
}
