// The files every new site starts from. Each site pins the version it came from in `.heyyy.json`,
// so upgrades can later arrive as changes the owner accepts (CLAUDE.md).
export const BOILERPLATE_VERSION = "0.1.0";

export function boilerplate(title: string): Record<string, string> {
  return {
    ".heyyy.json": `${JSON.stringify({ boilerplate: BOILERPLATE_VERSION }, null, 2)}\n`,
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
