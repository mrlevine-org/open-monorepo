// The one page layout heyyy draws everything in. WCAG 2.1 AA: language, title, one h1, visible focus, AA contrast.

export function escape(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

export function html(title: string, main: string, status = 200): Response {
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  body { font: 1.125rem/1.6 system-ui, sans-serif; color: #1a1a1a; background: #fff; margin: 0; }
  main { max-width: 36rem; margin: 0 auto; padding: 4rem 1rem; }
  h1 { font-size: 2.5rem; margin: 0 0 1rem; }
  a { color: #0a3d91; }
  a:focus-visible, button:focus-visible, input:focus-visible { outline: 3px solid #0a3d91; outline-offset: 3px; }
  .button, button { display: inline-block; padding: 0.75rem 1.25rem; background: #0a3d91; color: #fff; border: 0; border-radius: 0.5rem; font: inherit; text-decoration: none; cursor: pointer; }
  label { display: block; font-weight: 600; margin-bottom: 0.25rem; }
  input { font: inherit; padding: 0.6rem 0.75rem; border: 2px solid #595959; border-radius: 0.5rem; width: 100%; box-sizing: border-box; margin-bottom: 1rem; }
  ul { padding-left: 1.25rem; }
</style>
</head>
<body>
<main>
${main}
</main>
</body>
</html>
`;
  return new Response(page, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}
