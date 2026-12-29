// Checks the pages scripts/legal-pages.mjs just built: MyTextMate's privacy policy and terms (#604). No network.
//   npm run test:legal
import { readFileSync } from "node:fs";

const page = (name) => readFileSync(`public/legal/${name}.html`, "utf8");
const words = (name) => page(name).split('<h1 class="blog-post-title">')[1].split("</div></div>")[0];
const [privacy, terms] = [words("privacy"), words("terms")];
const source = readFileSync("../../packages/legal/terms.md", "utf8");
// Carriers check the texting terms, so each line has to reach the page word for word.
const texting = source.split("\n## MyTextMate\n")[1].split("\n## ")[0].split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2));
const plain = (html) => html.replace(/<[^>]+>/g, "");

const checks = [
  ["each page keeps its own top and footer", [page("privacy"), page("terms")].every((html) => html.startsWith("<!DOCTYPE html>") && html.includes("All Rights Reserved") && !html.includes("<!-- words -->"))],
  ["each page says when it changed", [privacy, terms].every((html) => /Last updated: [A-Z][a-z]+ \d+, 20\d\d/.test(html))],
  ["both give MyTextMate's own address, not Mr. Levine's", [privacy, terms].every((html) => html.includes("support@mytextmate.com") && !html.includes("privacy@mrlevine.org"))],
  ["neither names Mr. Levine or his other apps", ![privacy, terms].some((html) => /Levine|heyyy/i.test(html))],
  ["the texting terms are word for word", texting.length >= 7 && texting.every((line) => plain(terms).includes(line))],
];
const failed = checks.filter(([, ok]) => !ok);
for (const [name] of failed) console.log(`FAIL  ${name}`);
console.log(`${checks.length - failed.length}/${checks.length} passed`);
process.exitCode = failed.length ? 1 : 0;
