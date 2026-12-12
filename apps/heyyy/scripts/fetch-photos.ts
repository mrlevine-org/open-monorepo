// Puts a request's waiting photos where its agent placed them (ADR 0023), for the preview build and for Make it live:
//   PROGRESS_TOKEN=... node scripts/fetch-photos.ts <issue> <site folder>
// Prints each path it wrote, relative to the site folder. Every path is checked again here, and no link (symlink) is
// followed, so heyyy can't be made to write outside the site's content/ or static/.
import { diskSite } from "../src/disk-site.ts";
import { kindOf, placementOk } from "../src/photos.ts";

const [issue, site] = process.argv.slice(2);
const { PROGRESS_TOKEN } = process.env;
if (!/^[0-9]+$/.test(issue ?? "") || !site || !PROGRESS_TOKEN) {
  console.error("Usage: PROGRESS_TOKEN=... node scripts/fetch-photos.ts <issue> <site folder>");
  process.exit(2);
}

const HEYYY = "https://heyyy.website";
const headers = { authorization: `Bearer ${PROGRESS_TOKEN}` };
const listed = await fetch(`${HEYYY}/api/photos/${issue}`, { headers, signal: AbortSignal.timeout(15000) });
if (listed.status === 404) process.exit(0); // Not a waiting request: nothing to add.
if (!listed.ok) throw new Error(`heyyy didn't list the photos: ${listed.status}`);
const { photos } = (await listed.json()) as { photos: { file: string; paths: string[] }[] };
const files = diskSite(site);
for (const { file, paths } of photos) {
  if (!paths.length) continue;
  const response = await fetch(`${HEYYY}/api/photos/${issue}/${encodeURIComponent(file)}`, { headers, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`heyyy didn't send ${file}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!kindOf(bytes)) throw new Error(`${file} isn't a photo.`);
  for (const path of paths) {
    if (!placementOk(file, path)) throw new Error(`Refused: ${path} isn't a place for ${file}.`);
    await files.writeBytes(path, bytes);
    console.log(path);
  }
}
