// The files every new site starts from (#88, ADR 0006): heyyy's theme as a vendored Hugo module, its settings in
// hugo.yaml, and the brief. Each site pins the version it came from in `.heyyy.json`, so upgrades can later arrive as
// changes the owner accepts (CLAUDE.md). `about` is the start quiz's answers (#199).
import { withSection } from "./brief.ts";
import { THEME_FILES, THEME_GO_SUM, THEME_MODULE, THEME_VERSION } from "./theme-files.ts";
export const BOILERPLATE_VERSION = "0.3.0";

export function boilerplate(name: string, title: string, about = ""): Record<string, string> {
  return {
    ".heyyy.json": `${JSON.stringify({ boilerplate: BOILERPLATE_VERSION, theme: THEME_VERSION }, null, 2)}\n`,
    "AGENTS.md": about ? withSection(agents(title), "About", about) : agents(title),
    "CLAUDE.md": "@AGENTS.md\n",
    "README.md": `# ${title}\n\nA website made with [heyyy](https://heyyy.website). It's a Hugo site: run \`hugo server\` to preview it. Its theme is vendored in \`_vendor/\`, so it builds without fetching anything.\n`,
    "hugo.yaml": `baseURL: /
languageCode: en
title: ${JSON.stringify(title)}
module:
  imports:
    - path: ${THEME_MODULE}
markup:
  goldmark:
    renderer:
      unsafe: true
params:
  # The home page's title and welcome text (heyyy's theme is a fork of PaperMod).
  homeInfoParams:
    Title: ${JSON.stringify(title)}
    Content: "Welcome! This site is just getting started."
`,
    "go.mod": `module heyyy.website/sites/${name}\n\ngo 1.21\n\nrequire ${THEME_MODULE} ${THEME_VERSION} // indirect\n`,
    "go.sum": THEME_GO_SUM,
    ...THEME_FILES,
  };
}

// The site's brief (ADRs 0011 and 0013): the AI reads it on every request and keeps About, Rules, Ideas and Up next.
// Hugo only publishes content/, layouts/ and the like, so this file never reaches the live site.
export function agents(title: string): string {
  return `# ${title}

## About

(Not written yet. What this site is for, who visits, what they should do, how it sounds.)

## Rules

(Only what the owner says always, never or from now on.)

## How to work here

- This is a Hugo site on heyyy's theme, a fork of PaperMod, vendored in _vendor/heyyy.website/theme. Never change _vendor/, go.mod or go.sum.
- Settings and menus are in hugo.yaml. The home page's title and welcome text are params.homeInfoParams there.
- Pages are Markdown files in content/.
- To change how things look, add CSS in assets/css/extended/ (the theme loads every file there after its own). To change part of a page, copy the theme's file to the same path under layouts/ and change the copy.
- Keep every page accessible (WCAG 2.1 AA): text contrast of at least 4.5:1, a text alternative for every image, one h1 per page, a lang attribute, links that say where they go.
- A form posts to /api/form on the site itself and heyyy emails every field to the owner. Each input needs a name and a label.
- Make the smallest change that answers the request.

## Ideas

(The next 3 useful changes.)

## Up next

(Extra parts of requests, waiting their turn.)
`;
}
