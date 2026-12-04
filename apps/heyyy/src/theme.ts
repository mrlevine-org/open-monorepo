// heyyy's theme is published at heyyy.website/theme (#88, ADR 0006): sites import that address, and this answers Go's
// lookup with where the code lives, so the code can move without touching every site's go.mod.
// https://go.dev/ref/mod#vcs-find
export const THEME_MODULE = "heyyy.website/theme";
export const THEME_REPO = "https://github.com/mrlevine-org/heyyy-theme";

export function isThemePath(pathname: string): boolean {
  return pathname === "/theme" || pathname.startsWith("/theme/");
}

export function themeResponse(url: URL): Response {
  if (url.searchParams.get("go-get") !== "1") return Response.redirect(THEME_REPO, 302);
  const body = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="go-import" content="${THEME_MODULE} git ${THEME_REPO}">
<meta name="go-source" content="${THEME_MODULE} ${THEME_REPO} ${THEME_REPO}/tree/master{/dir} ${THEME_REPO}/blob/master{/dir}/{file}#L{line}">
<title>heyyy's theme</title>
</head>
<body><p><a href="${THEME_REPO}">heyyy's theme</a></p></body>
</html>
`;
  return new Response(body, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
