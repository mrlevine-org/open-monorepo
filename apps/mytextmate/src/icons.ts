// The website's icon on every Worker page on app and beta, so a browser tab shows MyTextMate's icon instead of one it
// remembered or Cloudflare Access's (Mr. Levine noticed 2026-11-12: the park's tab icon differed from settings').
// The files are the website's own (public/site/img), served on app and beta by index.ts, with /favicon.ico as the 32px.
export const ICON_32 = "/site/img/67dcc2283cc77a167b5b1faa_mytextmate-icon-32.png";
export const ICON_256 = "/site/img/67dcc1a80ce1a50342f155bf_mytextmate-icon-256.png";
export const ICON_LINKS = `<link rel="icon" type="image/png" sizes="32x32" href="${ICON_32}">
<link rel="apple-touch-icon" href="${ICON_256}">`;
