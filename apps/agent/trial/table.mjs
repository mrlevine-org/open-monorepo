// Turns every try's result.json into one table, for the run's page. Usage: table.mjs <folder of results>
import { globSync, readFileSync } from "node:fs";
const results = globSync(`${process.argv[2]}/**/result.json`).map((file) => JSON.parse(readFileSync(file, "utf8"))).sort((a, b) => a.model.localeCompare(b.model) || a.issue - b.issue);
const sum = (list, pick) => list.reduce((total, item) => total + (pick(item) ?? 0), 0);
const k = (count) => `${Math.round(count / 1000)}k`;
console.log("| Model | Fits the machine | Passed | Cost | Minutes | Read | Written |\n|---|---|---|---|---|---|---|");
for (const [model, list] of Object.entries(Object.groupBy(results, (result) => result.model)))
  console.log(`| ${model} | ${list[0].fits ? "yes" : "no"} | ${list.filter((result) => result.passed).length} of ${list.length} | $${sum(list, (r) => r.usage.cost).toFixed(2)} | ${sum(list, (r) => r.minutes).toFixed(0)} | ${k(sum(list, (r) => r.usage.input))} | ${k(sum(list, (r) => r.usage.output))} |`);
console.log("\n| Model | Issue | Passed | Why not | Steps | Tool errors | Minutes | Cost |\n|---|---|---|---|---|---|---|---|");
for (const r of results) {
  const why = [!r.files.length && "changed nothing", !r.fixed && "not fixed", r.broke.length && `broke ${r.broke.length}`, r.refused.length && `touched ${r.refused.join(", ")}`, r.timedOut && "ran out of time", r.usage.refused && "reached the cap"].filter(Boolean).join("; ");
  console.log(`| ${r.model} | #${r.issue} | ${r.passed ? "yes" : "no"} | ${why} | ${r.steps} | ${r.toolErrors} | ${r.minutes} | $${(r.usage.cost ?? 0).toFixed(3)} |`);
}
console.log(`\nTotal: $${sum(results, (r) => r.usage.cost).toFixed(2)}`);
