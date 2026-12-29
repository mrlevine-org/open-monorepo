// Keeps copies of a site's pages, styles, scripts, JSON and SVG in Cloudflare's cache (#1003). A file never changes
// within a version, so a copy whose address holds the version can be kept for a long time; only live.json names the
// live version and is always read from storage.
import type { SiteFiles } from "./serve.ts";

const CACHE_BASE = "https://files.heyyy.website";
const ETAG_HEADER = "x-heyyy-etag";
const KEPT = new Set(["html", "htm", "css", "js", "mjs", "json", "svg"]);

export type WaitUntil = (promise: Promise<unknown>) => void;

function isKept(key: string): boolean {
  const name = key.slice(key.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot >= 0 && KEPT.has(name.slice(dot + 1).toLowerCase());
}

function cacheUrl(key: string): string {
  return `${CACHE_BASE}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

export function keptFiles(files: SiteFiles, cache: Cache, waitUntil: WaitUntil): SiteFiles {
  return {
    getText(key) {
      return files.getText(key);
    },
    async getFile(key) {
      if (!isKept(key)) return files.getFile(key);

      const url = cacheUrl(key);
      try {
        const cached = await cache.match(url);
        if (cached) {
          return {
            body: cached.body ?? new Response("").body!,
            contentType: cached.headers.get("content-type") ?? "application/octet-stream",
            etag: cached.headers.get(ETAG_HEADER) ?? cached.headers.get("etag") ?? "",
          };
        }
      } catch {
        // A cache that can't be read still lets the visit go on from storage.
      }

      const file = await files.getFile(key);
      if (!file) return null;

      const bytes = new Uint8Array(await new Response(file.body).arrayBuffer());
      const copy = new Response(bytes, {
        headers: {
          "content-type": file.contentType,
          "cache-control": "public, max-age=31536000, immutable",
          [ETAG_HEADER]: file.etag,
        },
      });
      try {
        const saving = Promise.resolve(cache.put(url, copy)).catch(() => {});
        waitUntil(saving);
      } catch {
        // The visit still gets the file even if the save can't be scheduled.
      }
      return { body: new Response(bytes).body!, contentType: file.contentType, etag: file.etag };
    },
  };
}
