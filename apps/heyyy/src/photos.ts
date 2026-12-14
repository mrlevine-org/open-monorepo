// Photos an owner sends with a request (ADR 0023, #484). They wait in heyyy's private storage, under `_photos/<request
// id>/`, until the change goes live: no site name starts with `_`, so no address serves them. Before a photo is kept,
// everything but the picture is taken out: location, camera, time, comments and any file hidden after it.

export const MAX_PHOTOS = 10;
// The page shrinks photos before sending; this is for a phone that sends them whole.
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const PREFIX = "_photos";

export type PhotoKind = "jpg" | "png" | "webp";
export interface Photo {
  kind: PhotoKind;
  bytes: Uint8Array;
}

export const CONTENT_TYPES: Record<PhotoKind, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

// Where a request's photos wait.
export interface PhotoStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream<Uint8Array>; contentType: string } | null>;
  list(prefix: string): Promise<string[]>;
  delete(keys: string[]): Promise<void>;
}

export function r2Photos(bucket: R2Bucket): PhotoStore {
  return {
    async put(key, bytes, contentType) {
      await bucket.put(key, bytes, { httpMetadata: { contentType } });
    },
    async get(key) {
      const object = await bucket.get(key);
      return object ? { body: object.body, contentType: object.httpMetadata?.contentType ?? "application/octet-stream" } : null;
    },
    async list(prefix) {
      return (await bucket.list({ prefix })).objects.map((object) => object.key);
    },
    async delete(keys) {
      if (keys.length) await bucket.delete(keys);
    },
  };
}

// The photos in a request's form, checked and cleaned, or what to tell the owner. No photos is fine.
export async function photosFrom(form: FormData): Promise<{ photos: Photo[] } | { error: string }> {
  const files = form.getAll("photo").filter((value): value is File => typeof value !== "string" && value.size > 0);
  if (files.length > MAX_PHOTOS) return { error: `Send up to ${MAX_PHOTOS} photos at a time.` };
  const photos: Photo[] = [];
  for (const file of files) {
    if (file.size > MAX_PHOTO_BYTES) return { error: "One of your photos is too big. Each can be up to 15 MB." };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = kindOf(bytes);
    if (!kind) return { error: "One of your photos isn't a JPEG, PNG or WebP picture." };
    const clean = cleanPhoto(kind, bytes);
    if (!clean) return { error: "heyyy couldn't read one of your photos. Please try sending it again." };
    photos.push({ kind, bytes: clean });
  }
  return { photos };
}

// What a file is, from its first bytes; never from its name or the type the browser said.
export function kindOf(bytes: Uint8Array): PhotoKind | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  return null;
}

// The picture alone, or null when the file is broken.
export function cleanPhoto(kind: PhotoKind, bytes: Uint8Array): Uint8Array | null {
  try {
    return kind === "jpg" ? cleanJpeg(bytes) : kind === "png" ? cleanPng(bytes) : cleanWebp(bytes);
  } catch {
    return null;
  }
}

export const photoKey = (request: string, n: number, kind: PhotoKind) => `${PREFIX}/${request}/${n}.${kind}`;
export const photosPrefix = (request: string) => `${PREFIX}/${request}/`;
// A photo's file name in its request's folder: "1.jpg" up to "10.webp".
export const PHOTO_FILE = /^([1-9]|10)\.(jpg|png|webp)$/;

export async function savePhotos(store: PhotoStore, request: string, photos: Photo[]): Promise<void> {
  await Promise.all(photos.map((photo, i) => store.put(photoKey(request, i + 1, photo.kind), photo.bytes, CONTENT_TYPES[photo.kind])));
}

// A request's photo file names, in the order they were sent.
export async function photoFiles(store: PhotoStore, request: string): Promise<string[]> {
  const prefix = photosPrefix(request);
  return (await store.list(prefix))
    .map((key) => key.slice(prefix.length))
    .filter((file) => PHOTO_FILE.test(file))
    .sort((a, b) => parseInt(a) - parseInt(b));
}

// Where the agent put each photo in the site (ADR 0023), for the preview and for Make it live. A path is checked:
// inside content/ or static/, plain characters, and the photo's own extension.
export interface Placement {
  file: string;
  path: string;
  // The alt text the agent gave it, shown to Mr. Levine with the photo (#637).
  alt?: string;
}
const placedKey = (request: string) => `${photosPrefix(request)}placed.json`;
const PLACE = /^(content|static)\/[A-Za-z0-9._/-]{1,250}$/;
const EXTENSION: Record<PhotoKind, RegExp> = { jpg: /\.jpe?g$/i, png: /\.png$/i, webp: /\.webp$/i };

export function placementOk(file: string, path: string): boolean {
  const kind = PHOTO_FILE.exec(file)?.[2] as PhotoKind | undefined;
  return !!kind && PLACE.test(path) && !path.split("/").some((part) => part === ".." || part === "." || part === "") && EXTENSION[kind].test(path);
}

export async function savePlacements(store: PhotoStore, request: string, placements: Placement[]): Promise<void> {
  await store.put(placedKey(request), new TextEncoder().encode(JSON.stringify(placements)), "application/json");
}

export async function placementsOf(store: PhotoStore, request: string): Promise<Placement[]> {
  const saved = await store.get(placedKey(request));
  if (!saved) return [];
  const list = (await new Response(saved.body).json().catch(() => [])) as Placement[];
  return Array.isArray(list) ? list.filter((p) => p && typeof p.file === "string" && typeof p.path === "string" && placementOk(p.file, p.path)) : [];
}

export async function deletePhotos(store: PhotoStore, request: string): Promise<void> {
  await store.delete(await store.list(photosPrefix(request)));
}

function ascii(bytes: Uint8Array, at: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + length));
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

class Broken extends Error {}
function need(ok: boolean): void {
  if (!ok) throw new Broken();
}

// JPEG: keeps the picture, its color profile and which way up it goes. Drops Exif (location, camera, time), XMP,
// comments, extra pictures and anything after the end marker, where some phones hide a video.
function cleanJpeg(bytes: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [bytes.subarray(0, 2)];
  let orientation = 1;
  let at = 2;
  let placed = false;
  const placeOrientation = () => {
    if (placed) return;
    placed = true;
    if (orientation !== 1) out.push(orientationSegment(orientation));
  };
  for (;;) {
    need(at + 2 <= bytes.length && bytes[at] === 0xff);
    // 0xFF bytes may pad the space before a marker.
    while (bytes[at + 1] === 0xff && at + 3 <= bytes.length) at++;
    const marker = bytes[at + 1];
    if (marker === 0xd9) {
      out.push(bytes.subarray(at, at + 2));
      return join(out);
    }
    need(at + 4 <= bytes.length);
    need(marker !== 0xd8 && !(marker >= 0xd0 && marker <= 0xd7) && marker !== 0x01);
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    need(length >= 2 && at + 2 + length <= bytes.length);
    const segment = bytes.subarray(at, at + 2 + length);
    const data = bytes.subarray(at + 4, at + 2 + length);
    at += 2 + length;
    if (marker === 0xe1 && ascii(data, 0, 6) === "Exif\0\0") {
      orientation = exifOrientation(data.subarray(6)) ?? orientation;
      continue;
    }
    const keep = marker === 0xe0 || (marker === 0xe2 && ascii(data, 0, 12) === "ICC_PROFILE\0") || (marker === 0xee && ascii(data, 0, 5) === "Adobe") || marker < 0xe0;
    if (!keep) continue;
    // The orientation goes after JFIF's APP0, which must come first, and before the picture's own segments.
    if (marker !== 0xe0) placeOrientation();
    out.push(segment);
    if (marker === 0xda) {
      // The scan's data runs to the next marker that isn't a restart or an escaped 0xFF.
      const start = at;
      while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0x00 && !(bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7))) at++;
      need(at + 1 < bytes.length);
      out.push(bytes.subarray(start, at));
    }
  }
}

// Exif's Orientation (tag 0x0112) from its TIFF data, if it has one.
function exifOrientation(tiff: Uint8Array): number | null {
  const little = ascii(tiff, 0, 2) === "II";
  if (!little && ascii(tiff, 0, 2) !== "MM") return null;
  const u16 = (i: number) => (i + 2 <= tiff.length ? (little ? tiff[i] | (tiff[i + 1] << 8) : (tiff[i] << 8) | tiff[i + 1]) : -1);
  const u32 = (i: number) => (i + 4 <= tiff.length ? (little ? u16(i) + u16(i + 2) * 65536 : u16(i) * 65536 + u16(i + 2)) : -1);
  const ifd = u32(4);
  const count = u16(ifd);
  if (ifd < 8 || count < 0) return null;
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

// The smallest Exif that says only which way up the picture goes: "Exif", a big-endian TIFF header, one tag.
function orientationSegment(orientation: number): Uint8Array {
  const tiff = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const data = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const length = data.length + 2;
  return new Uint8Array([0xff, 0xe1, length >> 8, length & 0xff, ...data]);
}

// PNG: drops text, Exif and time chunks; keeps the picture and its color.
const PNG_DROPS = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);
function cleanPng(bytes: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [bytes.subarray(0, 8)];
  let at = 8;
  for (;;) {
    need(at + 12 <= bytes.length);
    const length = ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
    const type = ascii(bytes, at + 4, 4);
    const end = at + 12 + length;
    need(end <= bytes.length);
    if (!PNG_DROPS.has(type)) out.push(bytes.subarray(at, end));
    at = end;
    if (type === "IEND") return join(out);
  }
}

// WebP: drops its Exif and XMP chunks, and the flags that said it had them.
function cleanWebp(bytes: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [];
  let at = 12;
  while (at < bytes.length) {
    need(at + 8 <= bytes.length);
    const type = ascii(bytes, at, 4);
    const size = bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | ((bytes[at + 7] << 24) >>> 0);
    const end = at + 8 + size + (size % 2);
    need(at + 8 + size <= bytes.length);
    if (type !== "EXIF" && type !== "XMP ") {
      const chunk = bytes.slice(at, Math.min(end, bytes.length));
      if (type === "VP8X") chunk[8] &= ~0x0c;
      out.push(chunk);
    }
    at = end;
  }
  const body = join(out);
  const size = body.length + 4;
  return join([new Uint8Array([0x52, 0x49, 0x46, 0x46, size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, size >>> 24, 0x57, 0x45, 0x42, 0x50]), body]);
}
