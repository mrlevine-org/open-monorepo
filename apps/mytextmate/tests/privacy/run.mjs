// Checks public/legal/privacy.html is built from packages/legal/privacy.md for MyTextMate, and that the page
// around the policy (top, menu, footer, styles and scripts) did not change. No network.
//   npm run test:privacy

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const html = readFileSync("public/legal/privacy.html", "utf8");
const start = html.indexOf('<h1 class="blog-post-title">');
const end = html.indexOf("</div></div>", html.indexOf('<div class="w-richtext">'));
if (start < 0 || end < 0) {
  console.log("FAIL  public/legal/privacy.html no longer has the expected layout");
  process.exit(1);
}
const outside = html.slice(0, start) + html.slice(end);
const policy = html.slice(start, end);
const hash = (text) => createHash("sha256").update(text).digest("hex");

const expectedOutside = [
  ["top", html.slice(0, start), "ff4bccac35dc7c09d0248166f11ae62dc9269369ddf996b967898e5de2df0bde"],
  ["footer", html.slice(end), "064a11f94622da78a40ca0d3b878f7bcf260dae78dca9d87e92120a145f53e38"],
];

const headings = [...policy.matchAll(/<h([1-6])[^>]*>(.*?)<\/h\1>/g)].map((m) => [Number(m[1]), m[2]]);
const expectedHeadings = [
  [1, "Privacy Policy"],
  [2, "Everywhere"],
  [2, "Who helps us"],
  [2, "MyTextMate"],
  [2, "Changes and contact"],
];

const checks = [
  ["every expected section is there, in order, and no other", JSON.stringify(headings) === JSON.stringify(expectedHeadings)],
  ["the contact address is MyTextMate's", policy.includes("support@mytextmate.com") && !policy.includes("privacy@mrlevine.org")],
  ["the policy part never mentions Mr. Levine or heyyy", !/Levine|heyyy/i.test(policy)],
  ["the file outside the policy part did not change", expectedOutside.every(([, text, expected]) => hash(text) === expected)],
];

let failed = 0;
for (const [name, ok] of checks) {
  if (ok) continue;
  failed++;
  console.log(`FAIL  ${name}`);
}
console.log(`${checks.length - failed}/${checks.length} passed`);
if (failed) {
  console.log(`outside hashes: ${hash(html.slice(0, start))} ${hash(html.slice(end))}`);
  console.log(`headings: ${JSON.stringify(headings)}`);
  process.exit(1);
}
