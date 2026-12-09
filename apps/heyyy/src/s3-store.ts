// heyyy's R2 bucket reached from outside a Worker, over R2's S3 API (#369). GitHub Actions uses it to publish
// sites from the monorepo's sites/ folder, the same way the Worker's own `r2Store` does.
import type { SiteStore } from "./publish.ts";

// A fetch that signs its requests, such as aws4fetch's AwsClient.fetch.
export type SignedFetch = (url: string, init?: RequestInit) => Promise<Response>;

const PARALLEL_DELETES = 6;

// `base` is the bucket's address, such as https://<account>.r2.cloudflarestorage.com/heyyy-sites
export function s3Store(fetch: SignedFetch, base: string): SiteStore {
  const at = (key: string) => `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const ok = async (response: Response, what: string) => {
    if (!response.ok) throw new Error(`R2 ${what} failed: ${response.status} ${await response.text()}`);
    return response;
  };
  return {
    async put(key, body, _size, contentType) {
      // Small site files: read them whole, so the request has a known length.
      const bytes = typeof body === "string" ? body : new Uint8Array(await new Response(body).arrayBuffer());
      await ok(await fetch(at(key), { method: "PUT", body: bytes, headers: { "content-type": contentType } }), `put ${key}`);
    },
    async getText(key) {
      const response = await fetch(at(key));
      if (response.status === 404) return null;
      return (await ok(response, `get ${key}`)).text();
    },
    async list(prefix) {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const query = new URLSearchParams({ "list-type": "2", prefix });
        if (token) query.set("continuation-token", token);
        const xml = await (await ok(await fetch(`${base}?${query}`), `list ${prefix}`)).text();
        keys.push(...[...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((found) => unescapeXml(found[1])));
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? unescapeXml(xml.match(/<NextContinuationToken>([^<]*)</)?.[1] ?? "") || undefined : undefined;
      } while (token);
      return keys;
    },
    async delete(keys) {
      let next = 0;
      const workers = Array.from({ length: Math.min(PARALLEL_DELETES, keys.length) }, async () => {
        while (next < keys.length) {
          const key = keys[next++];
          await ok(await fetch(at(key), { method: "DELETE" }), `delete ${key}`);
        }
      });
      await Promise.all(workers);
    },
  };
}

function unescapeXml(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
