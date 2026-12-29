// The HECVAT, EDUCAUSE's security questionnaire for schools, filled and graded from our answers (schools slice 2,
// decided 2026-11-04).
//   npm run hecvat -- <EDUCAUSE's HECVAT .xlsx>                  grades our answers, writes nothing
//   npm run hecvat -- <EDUCAUSE's HECVAT .xlsx> <filled .xlsx>   also writes the filled workbook
// The answers live in the private Cloudflare bucket until every one is confirmed, one per question ID, each with its
// evidence in the code or setup, so every computer signed in to Cloudflare has the same ones (#1259). The workbook is
// EDUCAUSE's (downloaded in a browser: their site blocks scripts) and is never committed, blank or filled.
// Filling writes only the answer cells (columns C and D of each question's row), so every scoring formula, chart and
// dropdown stays as EDUCAUSE made it, and Excel recalculates the scores when the file opens.
// Grading reads EDUCAUSE's own compliant response for each question (the "Questions" tab), so it lists what a school's
// copy will flag, by importance, before we send it.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { readZip, writeZip } from "./zip.mjs";

const [input, output] = process.argv.slice(2);
if (!input) throw new Error("usage: npm run hecvat -- <EDUCAUSE's HECVAT .xlsx> [filled .xlsx]");
const { version, answers, ask = {} } = JSON.parse(
  execFileSync("npx", ["wrangler", "r2", "object", "get", "mrlevine-private/mytextmate/hecvat.json", "--remote", "--pipe"], { encoding: "utf8", shell: process.platform === "win32" }),
);

const entries = readZip(readFileSync(input));
const file = (name) => entries.find((entry) => entry.name === name);
const text = (name) => file(name).data.toString("utf8");
const unescape = (value) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const escape = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const shared = [...text("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, item]) =>
  unescape(item.replace(/<rPh[\s\S]*?<\/rPh>/g, "").replace(/<[^>]+>/g, "")),
);
const workbook = text("xl/workbook.xml");
const relations = text("xl/_rels/workbook.xml.rels");
const sheets = Object.fromEntries(
  [...workbook.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)].map(([, name, id]) => {
    const target = relations.match(new RegExp(`<Relationship [^>]*Id="${id}"[^>]*>`))[0].match(/Target="([^"]+)"/)[1];
    return [unescape(name), `xl/${target.replace(/^\/?xl\//, "")}`];
  }),
);

// The cells of one row, by column: their value (shared strings resolved) and whether a formula fills them.
function cellsOf(row) {
  const cells = {};
  for (const [, column, attributes, inner = ""] of row.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const raw = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? inner.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1];
    const value = raw === undefined ? "" : attributes.includes('t="s"') ? shared[Number(raw)] : unescape(raw);
    cells[column] = { value, formula: inner.includes("<f") };
  }
  return cells;
}
const rowsOf = (xml) => [...xml.matchAll(/<row [^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)].map(([, number, body]) => ({ number: Number(number), cells: cellsOf(body) }));

// The workbook's version, as its "Auto Responses" tab states it ("Version 4.1.6").
const found = rowsOf(text(sheets["Auto Responses"]))
  .flatMap(({ cells }) => Object.values(cells).map((cell) => cell.value.match(/^Version (\d+\.\d+\.\d+)$/)?.[1]))
  .find(Boolean);

// EDUCAUSE's question list: each question's compliant response and default importance.
const questions = new Map();
for (const { cells } of rowsOf(text(sheets.Questions))) {
  if (!/^[A-Z]{4}-\d{2}$/.test(cells.A?.value ?? "")) continue;
  questions.set(cells.A.value, { text: cells.B?.value ?? "", compliant: cells.U?.value ?? "", importance: cells.W?.value ?? "" });
}

// Where each question is answered: the first row with its ID whose answer cell isn't a formula (the Organization tab
// copies START HERE's general questions, for example).
const ANSWER_SHEETS = ["START HERE", "Organization", "Product", "Infrastructure", "IT Accessibility", "Case-Specific", "AI", "Privacy"];
const homes = new Map();
for (const sheet of ANSWER_SHEETS) {
  for (const { number, cells } of rowsOf(text(sheets[sheet]))) {
    const id = cells.A?.value;
    if (questions.has(id) && !homes.has(id) && !cells.C?.formula) homes.set(id, { sheet, row: number });
  }
}

// Which tabs and sections a school expects, from the qualifying questions (EDUCAUSE's rules, "Auto Responses" tab).
const yes = (id) => String(answers[id]?.answer ?? "").toLowerCase() === "yes";
const SECTIONS = { CONS: "REQU-03", HIPA: "REQU-05", PCID: "REQU-06", OPEM: "REQU-07" };
function applies(id) {
  const { sheet } = homes.get(id);
  if (sheet === "START HERE" || sheet === "Organization") return true;
  if (sheet === "Product" || sheet === "Infrastructure") return yes("REQU-01");
  if (sheet === "IT Accessibility") return yes("REQU-02");
  if (sheet === "AI") return yes("REQU-04");
  if (sheet === "Privacy") return yes("REQU-08");
  const section = SECTIONS[id.slice(0, 4)];
  return section ? yes(section) : true;
}

// Our answers, checked: every ID is EDUCAUSE's, and a scored question gets Yes, No or N/A.
const problems = [];
if (found !== version) problems.push(`hecvat.json answers version ${version}, but this workbook is ${found ?? "unknown"}`);
for (const [id, { answer }] of Object.entries(answers)) {
  if (!homes.has(id)) problems.push(`${id}: not a question in this workbook`);
  else if (["Yes", "No"].includes(questions.get(id).compliant) && !["Yes", "No", "N/A"].includes(answer)) problems.push(`${id}: answer must be Yes, No or N/A, not "${answer}"`);
}
// "ask" holds questions only Mr. Levine can answer (schools slice 4), each with a suggested answer and why.
for (const id of Object.keys(ask)) if (!homes.has(id)) problems.push(`${id} (ask): not a question in this workbook`);
if (problems.length) throw new Error(problems.join("\n"));

// The grade: what a school's copy will flag, most important first, and what's still unanswered.
const ORDER = ["Critical Importance", "Standard Importance", "Minor Importance"];
const applicable = [...homes.keys()].filter(applies);
const flagged = applicable
  .filter((id) => answers[id] && ["Yes", "No"].includes(questions.get(id).compliant) && answers[id].answer !== "N/A" && answers[id].answer !== questions.get(id).compliant)
  .sort((a, b) => ORDER.indexOf(questions.get(a).importance) - ORDER.indexOf(questions.get(b).importance));
const missing = applicable.filter((id) => !answers[id]);
const bySheet = {};
for (const id of missing) bySheet[homes.get(id).sheet] = (bySheet[homes.get(id).sheet] ?? 0) + 1;

console.log(`HECVAT ${found}: ${applicable.length - missing.length} of ${applicable.length} applicable questions answered, ${flagged.length} a school will flag.`);
for (const id of flagged) {
  const { text: question, compliant, importance } = questions.get(id);
  console.log(`  ${id} (${importance || "importance not set"}): ours ${answers[id].answer}, compliant ${compliant}: ${question.slice(0, 100)}`);
}
// An answer Mr. Levine gave but wants to double-check before any school sees it.
const unverified = Object.entries(answers).filter(([, { verify }]) => verify);
for (const [id, { verify }] of unverified) console.log(`Double-check before sending: ${id}: ${verify}`);
const asking = missing.filter((id) => ask[id]);
if (asking.length) console.log(`Waiting on Mr. Levine ("ask" in hecvat.json): ${asking.length}`);
if (missing.length) console.log(`Unanswered: ${Object.entries(bySheet).map(([sheet, count]) => `${sheet} ${count}`).join(", ")}`);

if (!output) process.exit(0);

// Writes one cell as text, keeping its style, in column order within its row.
function setCell(xml, column, row, value) {
  const reference = `${column}${row}`;
  const rowMatch = xml.match(new RegExp(`<row [^>]*r="${row}"[^>]*>([\\s\\S]*?)</row>`)) ?? xml.match(new RegExp(`<row [^>]*r="${row}"[^>]*/>`));
  if (!rowMatch) throw new Error(`row ${row} not found`);
  const existing = rowMatch[0].match(new RegExp(`<c r="${reference}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`));
  const style = existing?.[1].match(/ s="\d+"/)?.[0] ?? "";
  const cell = `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
  let newRow;
  if (existing) newRow = rowMatch[0].replace(existing[0], cell);
  else {
    const after = [...rowMatch[0].matchAll(/<c r="([A-Z]+)\d+"/g)].find(([, other]) => other.length > column.length || (other.length === column.length && other > column));
    newRow = after ? rowMatch[0].replace(after[0], `${cell}${after[0]}`) : rowMatch[0].replace(/<\/row>$/, `${cell}</row>`).replace(/\/>$/, `>${cell}</row>`);
  }
  return xml.replace(rowMatch[0], newRow);
}

const changed = {};
for (const [id, { answer, notes }] of Object.entries(answers)) {
  const { sheet, row } = homes.get(id);
  const path = sheets[sheet];
  changed[path] ??= text(path);
  changed[path] = setCell(changed[path], "C", row, String(answer));
  if (notes) changed[path] = setCell(changed[path], "D", row, notes);
}
// Excel recalculates every score when the filled file opens, instead of showing the blank file's cached ones.
changed["xl/workbook.xml"] = workbook.replace(/<calcPr([^>]*?)\/>/, (tag, attributes) => (attributes.includes("fullCalcOnLoad") ? tag : `<calcPr${attributes} fullCalcOnLoad="1"/>`));
writeFileSync(output, writeZip(entries.map((entry) => (changed[entry.name] ? { name: entry.name, data: Buffer.from(changed[entry.name], "utf8") } : entry))));
console.log(`Wrote ${output}: ${Object.keys(answers).length} answers. Open it in Excel to see EDUCAUSE's scores.`);
