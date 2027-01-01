// The college list behind "Find your college" (#1447): every U.S. college with its fall headcount, its tuition and its
// Canvas address, when we can match one.
//
//   node scripts/colleges.mjs        writes public/site/data/colleges.json, and each one's website in college-sites.json,
//                                  which src/colleges.ts compares with a signer's address
//
// Headcount is everyone taking classes for credit in the fall, full-time or part-time, counted once. Tuition is a year's
// in-state tuition and fees. Both are from IPEDS, the federal college survey; addresses are from Canvas's public school
// search. Public data only. Run it again when a new year is out, and change YEAR.

import { mkdirSync, writeFileSync } from "node:fs";
import { readZip } from "./zip.mjs";

const YEAR = 2023; // the newest with tuition posted (December 2026)

// A survey file's rows, by column name.
async function survey(name) {
  const res = await fetch(`https://nces.ed.gov/ipeds/datacenter/data/${name}.zip`);
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  const files = readZip(Buffer.from(await res.arrayBuffer()));
  // A revised file ("_rv") sits beside the first one.
  const file = files.find((f) => /_rv\.csv$/i.test(f.name)) ?? files.find((f) => /\.csv$/i.test(f.name));
  const rows = csv(new TextDecoder(name.startsWith("HD") ? "windows-1252" : "utf-8").decode(file.data).replace(/^(\uFEFF|ï»¿)/, ""));
  const head = rows.shift().map((cell) => cell.trim().toUpperCase());
  return rows.filter((row) => row.length === head.length).map((row) => Object.fromEntries(head.map((key, i) => [key, row[i].trim()])));
}

function csv(text) {
  const rows = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], row = rows.at(-1);
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') row[row.length - 1] += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  return rows;
}

async function canvasSchools() {
  const schools = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://canvas.instructure.com/api/v1/accounts/search?per_page=100&page=${page}`);
    if (!res.ok) throw new Error(`school search page ${page}: ${res.status}`);
    const batch = await res.json();
    if (!batch.length) return schools;
    for (const { name, domain } of batch) if (name && domain) schools.push({ name, domain: domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "") });
  }
}

const plain = (name) => name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/\b(the|at|of|in|main campus|campus)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
// "https://www.ucf.edu/about" is "ucf.edu".
const site = (address) => address.toLowerCase().replace(/^https?:\/\//, "").replace(/\.?(\/.*)?$/, "").split(".").slice(-2).join(".");

const [colleges, enrollment, costs, schools] = await Promise.all([survey(`HD${YEAR}`), survey(`EF${YEAR}A`), survey(`IC${YEAR}_AY`), canvasSchools()]);
const students = new Map(enrollment.filter((row) => row.EFALEVEL === "1").map((row) => [row.UNITID, Number(row.EFTOTLT)]));
const tuition = new Map(costs.map((row) => [row.UNITID, Number(row.CHG2AY3) || 0]));

// A match has to be the only one: two colleges that could both be an address get none, rather than a guess.
const group = (items, key) => Map.groupBy(items.filter(key), key);
const only = (list) => (list && new Set(list.map((item) => item.domain)).size === 1 ? list[0].domain : "");
const real = schools.filter(({ domain }) => !/\.(test|beta)\.|sandbox|k12|catalog/.test(domain));
const byName = group(real, (school) => plain(school.name));
const bySite = group(real.filter(({ domain }) => domain.endsWith(".edu")), (school) => site(school.domain));

const list = colleges
  .filter((row) => row.CYACTIVE === "1" && students.get(row.UNITID) > 0)
  .map((row) => ({ name: row.INSTNM, state: row.STABBR, students: students.get(row.UNITID), tuition: tuition.get(row.UNITID) ?? 0, site: site(row.WEBADDR), key: plain(row.INSTNM) }));
const names = group(list, (college) => college.key);
const sites = group(list, (college) => college.site);
const rows = list
  .map(({ name, state, students, tuition, site, key }) => {
    const domain = (names.get(key).length === 1 && only(byName.get(key))) || (sites.get(site)?.length === 1 && only(bySite.get(site))) || "";
    return [name, state, students, tuition, domain, site];
  })
  .sort((a, b) => b[2] - a[2]);

mkdirSync("public/site/data", { recursive: true });
writeFileSync("public/site/data/colleges.json", JSON.stringify({ year: YEAR, colleges: rows.map((row) => row.slice(0, 5)) }).replaceAll("],[", "],\n["));
writeFileSync("public/site/data/college-sites.json", JSON.stringify(rows.map((row) => [row[0], row[5]])).replaceAll("],[", "],\n["));
console.log(`${rows.length} colleges, ${rows.filter((row) => row[4]).length} with a Canvas address, ${rows.filter((row) => row[3]).length} with tuition`);
