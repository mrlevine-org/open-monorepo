// Publishes a built site to R2 (#76, ADR 0005). Every file goes under a new version folder first,
// then one small pointer object switches to it, so visitors never see half a site. The old version is deleted last.
import { OUTPUT, type BuildBox, type BuiltFile } from "./build.ts";

// Where built sites live. The real one is `r2Store`; tests use a fake.
export interface SiteStore {
  put(key: string, body: ReadableStream<Uint8Array> | string, size: number, contentType: string): Promise<void>;
  getText(key: string): Promise<string | null>;
  list(prefix: string): Promise<string[]>;
  delete(keys: string[]): Promise<void>;
}

// What `<site>/live.json` holds: which version visitors get.
export interface Live {
  version: string;
  commit: string;
  publishedAt: string;
  files: number;
}

export interface Published {
  version: string;
  files: number;
}

const PARALLEL_UPLOADS = 6;

export function liveKey(name: string): string {
  return `${name}/live.json`;
}

// A change waiting for its owner's approval (ADR 0022) is published the same way, with its own pointer. The site's
// own address shows it while it waits; its own domain never does.
export function previewKey(name: string): string {
  return `${name}/preview.json`;
}

export function versionKey(name: string, version: string, path: string): string {
  return `${name}/${version}/${path}`;
}

export async function publishSite(store: SiteStore, box: Pick<BuildBox, "read">, name: string, commit: string, files: BuiltFile[], now = new Date(), pointer = liveKey(name)): Promise<Published> {
  const version = `${now.getTime()}-${commit.slice(0, 7)}`;

  await eachLimited(files, PARALLEL_UPLOADS, async (file) => {
    const { body, size } = await box.read(`${OUTPUT}/${file.path}`);
    await store.put(versionKey(name, version, file.path), body, size, contentType(file.path));
  });

  const previous = parseLive(await store.getText(pointer));
  const live: Live = { version, commit, publishedAt: now.toISOString(), files: files.length };
  const json = JSON.stringify(live);
  await store.put(pointer, json, new TextEncoder().encode(json).length, "application/json");

  if (previous && previous.version !== version) {
    await store.delete(await store.list(`${name}/${previous.version}/`));
  }
  return { version, files: files.length };
}

// Takes a site's preview away: the pointer first, so visitors see the live site at once, then its files.
export async function clearPreview(store: SiteStore, name: string): Promise<void> {
  const preview = parseLive(await store.getText(previewKey(name)));
  if (!preview) return;
  await store.delete([previewKey(name)]);
  await store.delete(await store.list(`${name}/${preview.version}/`));
}

export function parseLive(text: string | null): Live | null {
  if (!text) return null;
  try {
    const live = JSON.parse(text) as Live;
    return typeof live.version === "string" ? live : null;
  } catch {
    return null;
  }
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json",
  xml: "application/xml",
  txt: "text/plain; charset=utf-8",
  map: "application/json",
  webmanifest: "application/manifest+json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  mp4: "video/mp4",
  webm: "video/webm",
  vtt: "text/vtt; charset=utf-8",
  pdf: "application/pdf",
};

export function contentType(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return TYPES[ext] ?? "application/octet-stream";
}

async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  });
  await Promise.all(workers);
}
