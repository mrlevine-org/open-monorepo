// Serves built sites at <name>.heyyy.website from R2 (#77, ADR 0005). Each visit reads `<name>/live.json`
// to find the live version, then that version's file. Hugo's pretty URLs map /about/ to about/index.html.
import { liveKey, parseLive, previewKey, versionKey } from "./publish.ts";

// Reading built files. The real one is `r2Store`; tests use a fake.
export interface SiteFiles {
  getText(key: string): Promise<string | null>;
  getFile(key: string): Promise<{ body: ReadableStream<Uint8Array>; contentType: string; etag: string } | null>;
}

const APEX = "heyyy.website";
const NAME = /^[a-z0-9][a-z0-9-]{1,62}$/;
const RESERVED = new Set(["www"]);

// Mr. Levine's own domains (root ADR 0013, #355): www.mrlevine.com serves his classes' site (root ADR 0015, #683).
// Only these exact hosts; a domain is never taken from a request.
const OWN_DOMAINS = new Map([
  ["www.mrlevine.com", "mrlevine"],
  ["www.mrslevine.com", "mrslevine"],
  ["www.3sweetcrumbs.com", "3sweetcrumbs"],
  // The privacy policy and terms (#624). The bare address is the site's own: it has no www.
  ["mrlevine.org", "mrlevine-org"],
]);

// A bare domain that goes to its www address, with the path and query kept.
const REDIRECTS = new Map([
  ["mrslevine.com", "www.mrslevine.com"],
  ["mrlevine.com", "www.mrlevine.com"],
  ["3sweetcrumbs.com", "www.3sweetcrumbs.com"],
]);

export function redirectFor(url: URL): string | null {
  const host = REDIRECTS.get(url.hostname);
  return host ? `https://${host}${url.pathname}${url.search}` : null;
}

// The old site served its videos at /videos/<name>.<ext>; they now live in the media bucket (root ADR 0014, #644).
// Only mrlevine, and only a video's own file, captions and poster, so old Canvas links and bookmarks keep working.
const OLD_VIDEO = /^\/videos\/([a-z0-9][a-z0-9-]*)\.(mp4|vtt|jpg)$/i;

export function videoRedirect(site: string, url: URL): string | null {
  const match = site === "mrlevine" ? OLD_VIDEO.exec(url.pathname) : null;
  return match ? `https://media.mrlevine.com/videos/${match[1]}.${match[2].toLowerCase()}` : null;
}

// "potato.heyyy.website" -> "potato". null for heyyy.website itself, or any address that isn't one site.
export function siteName(hostname: string): string | null {
  const own = OWN_DOMAINS.get(hostname);
  if (own) return own;
  if (!hostname.endsWith(`.${APEX}`)) return null;
  const label = hostname.slice(0, -APEX.length - 1);
  return NAME.test(label) ? label : null;
}

export function isReserved(name: string): boolean {
  return RESERVED.has(name);
}

// A site's own domain serves its live version. Its <name>.heyyy.website address serves the change waiting for its
// owner when there is one (ADR 0022), kept out of search engines and never cached, or the live version.
export function isPreviewHost(hostname: string): boolean {
  return !OWN_DOMAINS.has(hostname);
}

export async function serveSite(files: SiteFiles, name: string, request: Request, previewHost = false): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const video = videoRedirect(name, new URL(request.url));
  if (video) return Response.redirect(video, 301);
  const preview = previewHost ? parseLive(await files.getText(previewKey(name))) : null;
  const response = await serveVersion(files, name, preview ?? parseLive(await files.getText(liveKey(name))), request, !previewHost);
  if (!preview) return response;
  const headers = new Headers(response.headers);
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("cache-control", "no-store");
  headers.delete("etag");
  return new Response(response.body, { status: response.status, headers });
}

async function serveVersion(files: SiteFiles, name: string, live: { version: string } | null, request: Request, keepPages: boolean): Promise<Response> {
  if (!live) return noSite();

  const url = new URL(request.url);
  let path: string;
  try {
    path = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  } catch {
    return notFound(files, name, live.version, request);
  }
  if (path.split("/").some((part) => part === "..")) return notFound(files, name, live.version, request);

  const key = (p: string) => versionKey(name, live.version, p);
  const wanted = path === "" || path.endsWith("/") ? `${path}index.html` : path;
  const file = await files.getFile(key(wanted));
  if (file) return send(file, 200, request, cacheControl(wanted, file.contentType, keepPages));

  // /about -> /about/ when about/index.html exists, as Hugo's links expect.
  if (!path.endsWith("/") && (await files.getFile(key(`${path}/index.html`)))) {
    url.pathname = `${url.pathname}/`;
    return Response.redirect(url.toString(), 301);
  }
  return notFound(files, name, live.version, request);
}

async function notFound(files: SiteFiles, name: string, version: string, request: Request): Promise<Response> {
  const page = await files.getFile(versionKey(name, version, "404.html"));
  if (page) return send(page, 404, request, CHECK_BACK);
  return new Response("Page not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
}

function noSite(): Response {
  return new Response("There's no site at this address yet.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
}

const CHECK_BACK = "public, max-age=0, must-revalidate";

// How long a browser may reuse a file. On a site's own domain a page is kept 5 minutes, so one fetched ahead opens at once
// (#1001). Its heyyy address can start showing a waiting change at any time, so there a page always checks back. Hugo names
// its styles after what's in them, so they never change: a kept page still finds its styles after the next publish.
function cacheControl(path: string, contentType: string, keepPages: boolean): string {
  if (/\.[0-9a-f]{64}\.(css|js)$/.test(path)) return "public, max-age=31536000, immutable";
  return contentType.startsWith("text/html") && !keepPages ? CHECK_BACK : "public, max-age=300";
}

function send(file: { body: ReadableStream<Uint8Array>; contentType: string; etag: string }, status: number, request: Request, cache: string): Response {
  const headers = {
    "content-type": file.contentType,
    etag: file.etag,
    "cache-control": cache,
    "x-content-type-options": "nosniff",
  };
  if (request.headers.get("if-none-match") === file.etag && status === 200) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : file.body, { status, headers });
}
