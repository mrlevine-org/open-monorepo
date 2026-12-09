// Puts a built site live from the monorepo (#369): node apps/heyyy/scripts/publish-folder.ts <name> <built folder> <commit>
// Needs R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (an R2 token for the heyyy-sites bucket) and CLOUDFLARE_ACCOUNT_ID.
import { AwsClient } from "aws4fetch";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { publishFolder } from "../src/folder-publish.ts";
import { s3Store } from "../src/s3-store.ts";

const [name, dir, commit] = process.argv.slice(2);
const { R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, CLOUDFLARE_ACCOUNT_ID } = process.env;
if (!name || !dir || !commit) throw new Error("Usage: publish-folder.ts <name> <built folder> <commit>");
if (!R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !CLOUDFLARE_ACCOUNT_ID) throw new Error("Set R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and CLOUDFLARE_ACCOUNT_ID.");

const client = new AwsClient({ accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, service: "s3", region: "auto" });
const store = s3Store((url, init) => client.fetch(url, init), `https://${CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com/heyyy-sites`);

const entries = await readdir(dir, { recursive: true, withFileTypes: true });
const files = entries
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
  .map((path) => ({ path: relative(dir, path).split(sep).join("/"), full: path }));

const published = await publishFolder(store, {
  files: files.map(({ path }) => ({ path, size: 0 })),
  read: async (path) => {
    const bytes = await readFile(join(dir, path));
    return { body: new Response(bytes).body!, size: bytes.length };
  },
}, name, commit);
console.log(`${name}.heyyy.website is live: version ${published.version}, ${published.files} files.`);
