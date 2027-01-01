// Builds a college's papers as website pages, in the design of the other legal pages, so a page and its paper never drift
// apart: the accessibility report, the security and privacy program, and the college agreement. Run after any change to
// one of the papers in docs/:
//   node scripts/vpat-page.mjs
import { readFileSync, writeFileSync } from "node:fs";

// Each paper in docs/, its page in public/legal/, and its page's own script.
const PAPERS = [
  ["vpat", "accessibility"],
  ["security-and-privacy", "security"],
  ["college-agreement", "college-agreement", "/site/js/agreement.js"],
];
const template = readFileSync("public/legal/ai.html", "utf8");

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (text) =>
  escape(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "$1") // the site styles code as a dark box; addresses read better as plain text
    .replace(/([\w.]+@mytextmate\.com)/g, '<a href="mailto:$1">$1</a>')
    .replace(/\bmytextmate\.com(\/legal\/\w+)/g, '<a href="$1">mytextmate.com$1</a>')
    // A blank the agreement's script fills in from the college's quote.
    .replace(/\{(\w+)\}/g, '<span data-quote="$1">your quote fills this in</span>');

for (const [paper, name, script] of PAPERS) {
  const lines = readFileSync(`docs/${paper}.md`, "utf8").split("\n");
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
    .replace('<link href="/legal/ai" rel="canonical"/>', `<link href="/legal/${name}" rel="canonical"/>`)
    // The site's pages lowercase their whole address, which would break the college's link in the agreement's.
    .replace('<script src="/site/js/inline-6bc1e9712b9b.js"></script>\n', (lowercase) => (script ? "" : lowercase))
    .replace("</head>", `<link href="/site/css/report.css" rel="stylesheet" type="text/css">\n${script ? `<script src="${script}" defer></script>\n` : ""}</head>`);
  writeFileSync(`public/legal/${name}.html`, page);
  console.log(`public/legal/${name}.html: ${html.length} blocks`);
}
