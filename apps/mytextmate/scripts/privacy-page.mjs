// Builds public/legal/privacy.html from packages/legal/privacy.md, keeping the page's own top, menu, footer,
// styles and scripts. Run after any change to the policy:
//   node scripts/privacy-page.mjs
//   node scripts/privacy-page.mjs --check
import { readFileSync, writeFileSync } from "node:fs";

const sourcePath = "../../packages/legal/privacy.md";
const pagePath = "public/legal/privacy.html";

const escape = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (text) => {
  let html = escape(text);
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => `<a href="${url}">${label}</a>`);
  html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  return html;
};

const renderBody = (lines) => {
  const html = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = line.match(/^(#{2,6}) (.+)/);
    if (heading) {
      const level = heading[1].length;
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      i++;
      continue;
    }
    if (line.startsWith("- ")) {
      const items = [];
      while (i < lines.length && (lines[i].startsWith("- ") || (items.length && lines[i].startsWith("  ")))) {
        if (lines[i].startsWith("- ")) items.push(lines[i].slice(2).trim());
        else items[items.length - 1] += ` ${lines[i].trim()}`;
        i++;
      }
      html.push(`<ul>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`);
      continue;
    }
    const paragraph = [];
    while (i < lines.length && lines[i].trim() && !/^(#{2,6} |- )/.test(lines[i])) paragraph.push(lines[i++].trim());
    html.push(`<p>${inline(paragraph.join(" "))}</p>`);
  }
  return html.join("");
};

const markdown = readFileSync(sourcePath, "utf8").replace(/<!--[\s\S]*?-->\s*/, "");
const lines = markdown.split("\n");
let title = "";
let date = "";
const sections = new Map();
let current = null;
for (const line of lines) {
  if (line.startsWith("# ")) {
    title = line.slice(2).trim();
    continue;
  }
  if (line.startsWith("## ")) {
    current = line.slice(3).trim();
    sections.set(current, []);
    continue;
  }
  if (!current && line.startsWith("Last updated:")) {
    date = line.trim();
    continue;
  }
  if (current) sections.get(current).push(line);
}

const wanted = [
  { key: "Intro: MyTextMate", heading: null },
  { key: "Everywhere", heading: "Everywhere" },
  { key: "Who helps us", heading: "Who helps us" },
  { key: "MyTextMate", heading: "MyTextMate" },
  { key: "Changes and contact", heading: "Changes and contact" },
];
let policyHtml = "";
for (const { key, heading } of wanted) {
  const body = sections.get(key);
  if (!body) throw new Error(`${sourcePath} no longer has the section "${key}"`);
  const bodyLines = key === "Changes and contact"
    ? body.map((line) => line.replace(/privacy@mrlevine\.org \(MyTextMate: ([^)]+)\)/g, "$1"))
    : body;
  if (heading) policyHtml += `<h2>${escape(heading)}</h2>`;
  policyHtml += renderBody(bodyLines);
}
if (/Levine|heyyy/i.test(`${title} ${date} ${policyHtml}`)) {
  throw new Error(`MyTextMate's privacy page must not mention Mr. Levine or other apps: ${sourcePath}`);
}

const template = readFileSync(pagePath, "utf8");
const start = template.indexOf('<h1 class="blog-post-title">');
const end = template.indexOf("</div></div>", template.indexOf('<div class="w-richtext">'));
if (start < 0 || end < 0) throw new Error("public/legal/privacy.html no longer has the expected layout");
const page =
  template.slice(0, start) +
  `<h1 class="blog-post-title">${escape(title)}</h1><div class="w-richtext"><p><em>${escape(date)}</em></p>${policyHtml}` +
  template.slice(end);

if (process.argv.includes("--check")) {
  if (template !== page) {
    console.error("public/legal/privacy.html is out of date. Run: node scripts/privacy-page.mjs");
    process.exit(1);
  }
  console.log("public/legal/privacy.html is up to date");
} else {
  writeFileSync(pagePath, page);
  console.log(`public/legal/privacy.html: ${wanted.length} sections`);
}
