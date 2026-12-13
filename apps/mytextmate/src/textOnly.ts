// Where app.mytextmate.com sends visitors once our partner school has moved (move day, decided 2026-11-01): legacy texts no one after
// the move, so a student who reconnects Canvas in legacy's web app would hear nothing. This page sends them to texting
// instead. Served at /text-only, and for any address of legacy's web app on app.mytextmate.com since legacy retired
// (2026-11-12); a Cloudflare Redirect Rule pointed app there from move evening until then.

import { newToken } from "./core/connect";
import { ICON_LINKS } from "./icons";

// e.g. "+18885551234" as "(888) 555-1234"
export function phoneWords(number: string): string {
  const digits = number.replace(/^\+1/, "");
  return /^\d{10}$/.test(digits) ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : number;
}

// `connecting`: for a plain visit to app (or beta) with no path, where a student lands when a Canvas login doesn't come back
// with its code (an invited student did, then texted "did it connect", 2026-11-03).
export function textOnlyPage(number: string, { connecting = false } = {}): Response {
  const canvas = `sms:${number}?&body=canvas`;
  const nonce = newToken(); // only this page's own style applies (from the first monthly scan, 2026-11-05)
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${ICON_LINKS}
<title>MyTextMate</title>
<style nonce="${nonce}">
  body { font: 18px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 32rem; padding: 1.5rem 1rem; color: #1a1a1a; background: #fff; }
  h1 { font-size: 1.5rem; }
  a.button { display: block; text-align: center; padding: 0.9rem; border-radius: 0.5rem; background: #0b57d0; color: #fff; text-decoration: none; font-weight: 600; }
  @media (prefers-color-scheme: dark) {
    body { color: #eee; background: #121212; }
    a.button { background: #8ab4f8; color: #121212; }
  }
</style>
</head>
<body>
${connecting ? "<h1>Connecting Canvas?</h1>\n<p>If you just logged in to Canvas and ended up here, it didn't finish. Text \"canvas\" for a new link.</p>" : "<h1>MyTextMate is all texting now</h1>"}
<p>No app or website needed. Everything happens by text at <strong>${phoneWords(number)}</strong>.</p>
<p><a class="button" href="${canvas}">Text "canvas" to connect your classes</a></p>
<p>Or text anything you need to remember, like "dentist tues 3pm".</p>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; img-src 'self'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
