// The one page layout heyyy draws everything in (heyyy ADR 0010): friendly and warm, phone first.
// WCAG 2.1 AA: language, title, one h1, landmarks, visible focus, and every color pair checked
// (coral on cream 4.92:1, white on coral 5.18:1, text on cream 16.6:1, muted on cream 7.24:1).

export function escape(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

const STYLE = `
  :root {
    --coral: #C2410C;
    --cream: #FFF8F0;
    --ink: #1C1917;
    --muted: #57534E;
    --card: #FFFFFF;
    --line: #E7D9CC;
    font-family: ui-rounded, "SF Pro Rounded", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--cream); color: var(--ink); font-size: 1.125rem; line-height: 1.6; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 1rem; max-width: 40rem; margin: 0 auto; padding: 1rem 1.25rem; }
  .wordmark { font-weight: 800; font-size: 1.75rem; letter-spacing: -0.02em; color: var(--coral); text-decoration: none; }
  main { max-width: 40rem; margin: 0 auto; padding: 0.5rem 1.25rem 4rem; }
  h1 { font-size: 2rem; line-height: 1.2; margin: 1rem 0; }
  h2 { font-size: 1.35rem; margin: 2rem 0 0.5rem; }
  a { color: var(--coral); text-underline-offset: 0.15em; }
  p, ul { margin: 0 0 1rem; }
  ul { padding-left: 1.25rem; }
  .muted { color: var(--muted); }
  label { display: block; font-weight: 700; margin-bottom: 0.35rem; }
  input, textarea { font: inherit; width: 100%; padding: 0.75rem 1rem; border: 2px solid var(--muted); border-radius: 0.9rem; background: var(--card); color: var(--ink); margin-bottom: 0.75rem; }
  .button, button { display: inline-block; font: inherit; font-weight: 700; padding: 0.75rem 1.4rem; border: 0; border-radius: 999px; background: var(--coral); color: #FFFFFF; text-decoration: none; cursor: pointer; min-height: 2.75rem; }
  .quiet { background: transparent; color: var(--coral); padding: 0.5rem 0.75rem; }
  a:focus-visible, button:focus-visible, input:focus-visible, summary:focus-visible { outline: 3px solid var(--coral); outline-offset: 3px; }
  form { margin: 0 0 1rem; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 1.25rem; padding: 1.25rem; margin: 0 0 1rem; }
  [role="alert"] { background: var(--card); border-left: 6px solid var(--coral); border-radius: 0.75rem; padding: 0.9rem 1rem; }
  code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; background: var(--card); padding: 0.75rem; border-radius: 0.75rem; }
  .top form { margin: 0; }
  .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .banner { background: var(--card); border-left: 6px solid var(--coral); border-radius: 0.75rem; padding: 0.9rem 1rem 0.1rem; margin: 0 0 1.25rem; }
  .banner form { margin: 0 0 0.9rem; }
  .preview iframe { display: block; width: 100%; height: 20rem; border: 1px solid var(--line); border-radius: 1rem; background: var(--card); }
  .preview p { margin: 0.5rem 0 1.25rem; }
  .ask { margin-bottom: 1.5rem; }
  .quiz fieldset { border: 0; padding: 0; margin: 0 0 1rem; min-width: 0; }
  .quiz legend { font-weight: 700; font-size: 1.35rem; line-height: 1.3; padding: 0; margin: 0 0 0.75rem; }
  .quiz .step { display: block; font-size: 0.95rem; font-weight: 600; color: var(--muted); }
  .option { display: flex; gap: 0.6rem; align-items: flex-start; background: var(--card); border: 2px solid var(--line); border-radius: 1rem; padding: 0.75rem 1rem; margin: 0 0 0.5rem; font-weight: 400; cursor: pointer; }
  .option:has(input:checked), .option.other:has(input:not(:placeholder-shown)) { border-color: var(--coral); }
  .quiz .pick-any { display: block; font-size: 0.95rem; font-weight: 400; color: var(--muted); }
  .option input[type="radio"], .option input[type="checkbox"] { width: 1.25rem; height: 1.25rem; margin: 0.2rem 0 0; flex: none; accent-color: var(--coral); }
  .option .number { color: var(--muted); font-weight: 600; min-width: 1.25rem; }
  .option > span:last-child { flex: 1; min-width: 0; }
  .option-label { display: inline; font-weight: 700; margin: 0; }
  .option-description { display: block; color: var(--muted); font-size: 0.95rem; }
  .option.other { cursor: default; padding-left: calc(1rem + 1.25rem + 0.6rem); }
  .option.other input { margin: 0.4rem 0 0; }
  .tag { display: inline-block; font-size: 0.8rem; font-weight: 700; color: #FFFFFF; background: var(--coral); border-radius: 999px; padding: 0 0.55rem; margin-left: 0.25rem; vertical-align: 0.1em; }
  .quiz > button[type="submit"] { width: 100%; }
  textarea { display: block; min-height: 5.5rem; resize: vertical; }
  .try-again { margin: 1.5rem 0; }
  .quiz .photos { margin: 0 0 1rem; }
  .quiz .photos input { display: block; margin: 0.4rem 0 0; max-width: 100%; }
  .quiz .photos p:empty { display: none; }
  .sent-photos { list-style: none; padding: 0; margin: 0.5rem 0 1rem; display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .sent-photos img { display: block; width: 96px; height: 96px; object-fit: cover; border-radius: 8px; }
  .review-photos { list-style: none; padding: 0; margin: 0 0 1rem; }
  .review-photos li { margin-bottom: 1.5rem; }
  .review-photos img { display: block; max-width: 100%; height: auto; border-radius: 8px; }
  .history ul { list-style: none; padding: 0 0 0 1.5rem; border-left: 2px solid var(--line); margin-left: 0.45rem; }
  .history li { position: relative; padding: 0.45rem 0; }
  .history li::before { content: ""; position: absolute; left: calc(-1.5rem - 0.45rem - 1px); top: 0.95rem; width: 0.9rem; height: 0.9rem; border-radius: 50%; background: var(--cream); border: 3px solid var(--coral); box-sizing: border-box; }
  .history li:first-child::before { background: var(--coral); }
  .history .muted { display: block; font-size: 0.9rem; }
  .sites { list-style: none; padding: 0; }
  .steps { list-style: none; padding: 0; margin: 1.5rem 0; }
  .steps li { display: flex; gap: 0.75rem; align-items: baseline; padding: 0.6rem 0; font-size: 1.2rem; }
  .steps .mark { width: 1.5rem; text-align: center; color: var(--coral); font-weight: 800; }
  .steps .now { font-weight: 700; }
  .steps .now .mark { position: relative; color: transparent; }
  .steps .now .mark::after { content: ""; position: absolute; left: 50%; top: 50%; width: 1.1rem; height: 1.1rem; margin: -0.55rem 0 0 -0.55rem; border: 3px solid var(--line); border-top-color: var(--coral); border-radius: 50%; box-sizing: border-box; animation: heyyy-spin 0.9s linear infinite; }
  @keyframes heyyy-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .steps .now .mark::after { animation: none; border-color: var(--coral); } }
  .steps .next { color: var(--muted); }
  .steps .next .mark { color: var(--muted); }
  .foot { max-width: 40rem; margin: 0 auto; padding: 0 1.25rem 2rem; font-size: 0.95rem; color: var(--muted); }
  main.wide, .foot.wide { max-width: 72rem; }
  .top.wide { max-width: 72rem; }
  @media (min-width: 48rem) { body { font-size: 1.1875rem; } h1 { font-size: 2.5rem; } }
  @media (min-width: 64rem) {
    .site { display: grid; grid-template-columns: 3fr 2fr; grid-template-rows: auto 1fr; column-gap: 2rem; align-items: start; }
    .site .preview { grid-column: 1; grid-row: 1 / span 2; }
    .site .ask { grid-column: 2; grid-row: 1; }
    .site .history { grid-column: 2; grid-row: 2; }
    .preview iframe { height: 36rem; }
  }
`;

export interface PageOptions {
  // Signed-in pages get Sign out in the header.
  signedIn?: boolean;
  // The site page uses the full width on a laptop, with the preview beside the request box.
  wide?: boolean;
  headers?: Record<string, string>;
}

export function html(title: string, main: string, status = 200, options: PageOptions = {}): Response {
  const wide = options.wide ? " wide" : "";
  const signOut = options.signedIn ? `<form method="post" action="/auth/sign-out"><button type="submit" class="quiet">Sign out</button></form>` : "";
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#FFF8F0">
<title>${escape(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<header class="top${wide}"><a class="wordmark" href="/">heyyy</a>${signOut}</header>
<main${wide ? ` class="wide"` : ""}>
${main}
</main>
<footer class="foot${wide}"><a href="https://mrlevine.org/privacy/">Privacy</a> · <a href="https://mrlevine.org/terms/">Terms</a></footer>
</body>
</html>
`;
  return new Response(page, { status, headers: { "content-type": "text/html; charset=utf-8", ...options.headers } });
}
