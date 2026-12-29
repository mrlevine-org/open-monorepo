// Builds the privacy policy and terms pages, public/legal/privacy.html and terms.html, from the one source every app
// shares, packages/legal (#604). Wrangler runs it before each deploy and local run (wrangler.jsonc), so a page can't fall
// behind the source. legal/ holds each page's own top, menu and footer.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const app = join(import.meta.dirname, "..");

// Each page's sections, in order. The first is its intro, which has no heading.
const PAGES = {
  privacy: ["Intro: MyTextMate", "Everywhere", "Who helps us", "MyTextMate", "Changes and contact"],
  terms: [
    "Intro: MyTextMate",
    "Use them fairly",
    "What's yours and what's ours",
    "AI makes mistakes",
    "No promises, limited liability",
    "Links, changes and law",
    "MyTextMate",
    "Contact",
  ],
};

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (text) =>
  escape(text)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/(^|\s)(https:\/\/[^\s<]+[^\s<.,])/g, '$1<a href="$2">$2</a>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

// Paragraphs and lists are all the source uses inside a section.
const render = (body) =>
  body
    .trim()
    .split(/\n\n+/)
    .map((block) =>
      block.startsWith("- ")
        ? `<ul>${block.slice(2).split("\n- ").map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`
        : `<p>${inline(block.replace(/\n/g, " "))}</p>`,
    )
    .join("");

for (const [name, wanted] of Object.entries(PAGES)) {
  const source = readFileSync(join(app, `../../packages/legal/${name}.md`), "utf8").replace(/<!--[\s\S]*?-->/, "");
  const [top, ...rest] = source.split(/^## /m);
  const sections = new Map(rest.map((section) => [section.slice(0, section.indexOf("\n")).trim(), section.slice(section.indexOf("\n"))]));
  const title = top.match(/^# (.+)/m)[1];
  const date = top.match(/^Last updated: .+/m)[0];
  let words = `<h1 class="blog-post-title">${escape(title)}</h1><div class="w-richtext"><p><em>${date}</em></p>`;
  for (const [i, section] of wanted.entries()) {
    if (!sections.has(section)) throw new Error(`packages/legal/${name}.md no longer has the section "${section}"`);
    // The shared contact line names both addresses; this page gives only its own.
    const body = sections.get(section).replace(/privacy@mrlevine\.org \(MyTextMate: ([^)]+)\)/, "$1");
    words += `${i ? `<h2>${escape(section)}</h2>` : ""}${render(body)}`;
  }
  if (/Levine|heyyy/i.test(words)) throw new Error(`MyTextMate's ${name} page must not mention Mr. Levine or his other apps`);
  const page = readFileSync(join(app, `legal/${name}.html`), "utf8");
  if (page.split("<!-- words -->").length !== 2) throw new Error(`legal/${name}.html needs one <!-- words -->`);
  writeFileSync(join(app, `public/legal/${name}.html`), page.replace("<!-- words -->", () => words));
}
