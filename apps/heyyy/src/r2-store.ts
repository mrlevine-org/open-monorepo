// Built sites in R2 (#76). Streams go straight from the build container to R2, so big files never sit in memory.
import type { SiteStore } from "./publish.ts";
import type { SiteFiles } from "./serve.ts";

const DELETE_BATCH = 1000; // R2's most keys per delete call.

export function r2Store(bucket: R2Bucket): SiteStore & SiteFiles {
  return {
    async getFile(key) {
      const object = await bucket.get(key);
      if (!object) return null;
      return { body: object.body, contentType: object.httpMetadata?.contentType ?? "application/octet-stream", etag: object.httpEtag };
    },
    async put(key, body, size, contentType) {
      const httpMetadata = { contentType };
      if (typeof body === "string") {
        await bucket.put(key, body, { httpMetadata });
        return;
      }
      // R2 needs to know a stream's length up front.
      const fixed = new FixedLengthStream(size);
      await Promise.all([body.pipeTo(fixed.writable), bucket.put(key, fixed.readable, { httpMetadata })]);
    },
    async getText(key) {
      const object = await bucket.get(key);
      return object ? object.text() : null;
    },
    async list(prefix) {
      const keys: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix, cursor });
        keys.push(...page.objects.map((object) => object.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return keys;
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += DELETE_BATCH) await bucket.delete(keys.slice(i, i + DELETE_BATCH));
    },
  };
}
