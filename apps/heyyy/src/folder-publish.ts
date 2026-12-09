// Publishes a site from the monorepo's sites/<name>/ (root ADR 0013, #369): GitHub Actions builds it with Hugo,
// then this puts the built folder live through `publishSite`, the same version-then-pointer steps the Sandbox uses.
import { OUTPUT, type BuiltFile } from "./build.ts";
import { liveKey, publishSite, type Published, type SiteStore } from "./publish.ts";
import { isReserved, siteName } from "./serve.ts";

// Marks a site as the monorepo's, so a publish never replaces a site the old Artifacts flow put live.
export function sourceKey(name: string): string {
  return `${name}/source.json`;
}

// The files of a built folder, and how to read each one.
export interface Folder {
  files: BuiltFile[];
  read(path: string): Promise<{ body: ReadableStream<Uint8Array>; size: number }>;
}

export async function publishFolder(store: SiteStore, folder: Folder, name: string, commit: string, now = new Date()): Promise<Published> {
  if (siteName(`${name}.heyyy.website`) !== name || isReserved(name)) {
    throw new Error(`"${name}" can't be a site's name: use 2 to 63 lowercase letters, digits or hyphens.`);
  }
  const ours = (await store.getText(sourceKey(name))) !== null;
  if (!ours && (await store.getText(liveKey(name))) !== null) {
    throw new Error(`${name}.heyyy.website is already a site made in heyyy itself. Pick another name, or remove that site first.`);
  }
  if (!ours) {
    const marker = JSON.stringify({ source: "monorepo", path: `sites/${name}` });
    await store.put(sourceKey(name), marker, new TextEncoder().encode(marker).length, "application/json");
  }
  // publishSite reads each file at the Sandbox's output path; here that's the built folder.
  const box = { read: (path: string) => folder.read(path.slice(OUTPUT.length + 1)) };
  return publishSite(store, box, name, commit, folder.files, now);
}
