// Builds the website's accessibility report page (public/legal/accessibility.html) from docs/vpat.md, in the design of
// the other legal pages, so the page and the report never drift apart. Run after any change to docs/vpat.md:
//   node scripts/vpat-page.mjs
import { readFileSync, writeFileSync } from "node:fs";

const markdown = readFileSync("docs/vpat.md", "utf8");
const template = readFileSync("public/legal/ai.html", "utf8");

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (text) =>
  escape(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "$1") // the site styles code as a dark box; addresses read better as plain text
    .replace(/([\w.]+@mytextmate\.com)/g, '<a href="mailto:$1">$1</a>');

const lines = markdown.split("\n");
let title = "";
const html = [];
for (let i = 0; i < lines.length; ) {
  const line = lines[i];
  if (!line.trim()) { i++; continue; }
  if (line.startsWith("# ")) { title = line.slice(2).trim(); i++; continue; }
  // Every section heading on the site is level 1 (the report says so), subsections included.
  const heading = line.match(/^#{2,3} (.+)/);
  if (heading) { html.push(`<h1>${inline(heading[1])}</h1>`); i++; continue; }
  if (line.startsWith("|")) {
    const rows = [];
    while (lines[i]?.startsWith("|")) rows.push(lines[i++].split("|").slice(1, -1).map((cell) => cell.trim()));
    const [head, , ...body] = rows;
    html.push(
      `<div class="report-table"><table><thead><tr>${head.map((cell) => `<th scope="col">${inline(cell)}</th>`).join("")}</tr></thead><tbody>` +
        body
          .map((row) => `<tr>${row.map((cell, n) => (n === 0 ? `<th scope="row">${inline(cell)}</th>` : `<td data-label="${escape(head[n])}">${inline(cell)}</td>`)).join("")}</tr>`)
          .join("") +
        "</tbody></table></div>",
    );
    continue;
  }
  if (line.startsWith("- ")) {
    const items = [];
    while (lines[i]?.startsWith("- ") || (items.length && lines[i]?.startsWith("  "))) {
      if (lines[i].startsWith("- ")) items.push(lines[i].slice(2).trim());
      else items[items.length - 1] += ` ${lines[i].trim()}`;
      i++;
    }
    html.push(`<ul>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`);
    continue;
  }
  const paragraph = [];
  while (lines[i]?.trim() && !/^(#|\||- )/.test(lines[i])) paragraph.push(lines[i++].trim());
  html.push(`<p>${inline(paragraph.join(" "))}</p>`);
}

const start = template.indexOf('<h1 class="blog-post-title">');
const end = template.indexOf("</div></div>", template.indexOf('<div class="w-richtext">'));
if (start < 0 || end < 0) throw new Error("public/legal/ai.html no longer has the expected layout");
const pageTitle = `${escape(title)} | MyTextMate`;
const page = (template.slice(0, start) + `<h1 class="blog-post-title">${escape(title)}</h1><div class="w-richtext">${html.join("")}` + template.slice(end))
  .replaceAll("How MyTextMate Uses AI | MyTextMate", pageTitle)
  .replace('<link href="/legal/ai" rel="canonical"/>', '<link href="/legal/accessibility" rel="canonical"/>')
  .replace("</head>", '<link href="/site/css/report.css" rel="stylesheet" type="text/css">\n</head>');
writeFileSync("public/legal/accessibility.html", page);
console.log(`public/legal/accessibility.html: ${html.length} blocks`);
