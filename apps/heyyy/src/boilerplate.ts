// The files every new site starts from. Each site pins the version it came from in `.heyyy.json`,
// so upgrades can later arrive as changes the owner accepts (CLAUDE.md). `about` is the start quiz's answers (#199).
import { withSection } from "./brief.ts";
export const BOILERPLATE_VERSION = "0.2.0";

export function boilerplate(title: string, about = ""): Record<string, string> {
  return {
    ".heyyy.json": `${JSON.stringify({ boilerplate: BOILERPLATE_VERSION }, null, 2)}\n`,
    "AGENTS.md": about ? withSection(agents(title), "About", about) : agents(title),
    "CLAUDE.md": "@AGENTS.md\n",
    "README.md": `# ${title}\n\nA website made with [heyyy](https://heyyy.website). It's a Hugo site: run \`hugo server\` to preview it.\n`,
    "hugo.toml": `baseURL = "/"\nlanguageCode = "en"\ntitle = ${JSON.stringify(title)}\n`,
    "content/_index.md": `---\ntitle: ${JSON.stringify(title)}\n---\n\nWelcome! Ask heyyy for any change, in plain English.\n`,
    "layouts/index.html": `<!doctype html>
<html lang="{{ site.LanguageCode }}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{ site.Title }}</title>
<style>
  body { font: 1.125rem/1.6 system-ui, sans-serif; color: #1a1a1a; background: #fff; margin: 0; }
  main { max-width: 40rem; margin: 0 auto; padding: 4rem 1rem; }
  a { color: #0a3d91; }
</style>
</head>
<body>
<main>
<h1>{{ .Title }}</h1>
{{ .Content }}
</main>
</body>
</html>
`,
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

- This is a Hugo site. The home page text is in content/_index.md, its layout in layouts/index.html, settings in hugo.toml.
- Never touch _vendor/, go.mod or go.sum.
- Keep every page accessible (WCAG 2.1 AA): text contrast of at least 4.5:1, a text alternative for every image, one h1 per page, a lang attribute, links that say where they go.
- Make the smallest change that answers the request.

## Ideas

(The next 3 useful changes.)

## Up next

(Extra parts of requests, waiting their turn.)
`;
}
