import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cleanPhoto, kindOf, MAX_PHOTO_BYTES, photosFrom } from "../src/photos.ts";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((part) => (typeof part === "string" ? [...part].map((c) => c.charCodeAt(0)) : part)));
const text = (data: Uint8Array) => String.fromCharCode(...data);
const segment = (marker: number, data: Uint8Array) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data];

// A JPEG's Exif: little-endian TIFF with Orientation and a GPS pointer, plus where a phone might be.
function exif(orientation: number) {
  const tiff = bytes("II", [0x2a, 0, 8, 0, 0, 0], [2, 0], [0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0], [0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0], [0, 0, 0, 0], "GPS 26.1224N 80.1373W");
  return bytes("Exif\0\0", [...tiff]);
}

function jpeg(options: { orientation?: number } = {}) {
  return bytes(
    [0xff, 0xd8],
    segment(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0])),
    segment(0xe1, exif(options.orientation ?? 1)),
    segment(0xe1, bytes("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>Fort Lauderdale</x:xmpmeta>")),
    segment(0xe2, bytes("ICC_PROFILE\0", [1, 1], "colors")),
    segment(0xfe, bytes("Shot on a phone at school")),
    segment(0xdb, bytes([0, ...Array(64).fill(1)])),
    segment(0xda, bytes([1, 1, 0, 0, 0x3f, 0])),
    [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56],
    [0xff, 0xd9],
    "ftypmp4 a hidden video",
  );
}

test("a JPEG keeps its picture and color, and loses where and when it was taken", () => {
  const clean = cleanPhoto("jpg", jpeg())!;
  const kept = text(clean);
  for (const gone of ["GPS", "Exif", "Fort Lauderdale", "Shot on a phone", "hidden video"]) assert.ok(!kept.includes(gone), gone);
  assert.ok(kept.includes("JFIF") && kept.includes("ICC_PROFILE"));
  // The picture's own data, escaped bytes and restart markers included, to the end marker.
  assert.ok(kept.endsWith(text(bytes([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd9]))));
  assert.deepEqual(cleanPhoto("jpg", clean), clean, "cleaning twice changes nothing");
});

test("a JPEG keeps which way up it goes, and nothing else from its Exif", () => {
  const clean = cleanPhoto("jpg", jpeg({ orientation: 6 }))!;
  const kept = text(clean);
  assert.equal(kept.split("Exif").length, 2, "one small Exif");
  assert.ok(kept.includes(text(bytes([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]))), "Orientation 6");
  assert.ok(!kept.includes("GPS"));
  // JFIF stays first.
  assert.equal(text(clean.subarray(6, 10)), "JFIF");
});

test("a real photo from a site comes through whole", () => {
  const real = new Uint8Array(readFileSync(`${import.meta.dirname}/../../../sites/mrslevine/content/kindergarten/recess/images/recess/01.jpeg`));
  const clean = cleanPhoto("jpg", real)!;
  assert.ok(clean.length > real.length * 0.9);
  assert.deepEqual([...clean.subarray(-2)], [0xff, 0xd9]);
  assert.deepEqual(cleanPhoto("jpg", clean), clean);
});

test("a PNG loses its text, Exif and time", () => {
  const chunk = (type: string, data: string) => bytes([0, 0, 0, data.length], type, data, [0, 0, 0, 0]);
  const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [...chunk("IHDR", "1234567890123")], [...chunk("tEXt", "Location\0Home")], [...chunk("eXIf", "MM GPS")], [...chunk("tIME", "1234567")], [...chunk("IDAT", "pixels")], [...chunk("IEND", "")]);
  const kept = text(cleanPhoto("png", png)!);
  assert.ok(kept.includes("IHDR") && kept.includes("pixels") && kept.endsWith(text(chunk("IEND", ""))));
  for (const gone of ["tEXt", "Home", "eXIf", "GPS", "tIME"]) assert.ok(!kept.includes(gone), gone);
});

test("a WebP loses its Exif and XMP, and stops saying it has them", () => {
  const chunk = (type: string, data: number[] | string) => {
    const body = bytes(data);
    return bytes(type, [body.length, 0, 0, 0], [...body], body.length % 2 ? [0] : []);
  };
  const inner = bytes([...chunk("VP8X", [0x0c | 0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0])], [...chunk("VP8 ", "pixels")], [...chunk("EXIF", "GPS here")], [...chunk("XMP ", "<xmp>")]);
  const webp = bytes("RIFF", [(inner.length + 4) & 0xff, 0, 0, 0], "WEBP", [...inner]);
  const clean = cleanPhoto("webp", webp)!;
  const kept = text(clean);
  assert.ok(kept.includes("pixels") && !kept.includes("GPS") && !kept.includes("<xmp>"));
  assert.equal(clean[20], 0x10, "the Exif and XMP flags are off; the alpha flag stays");
  assert.equal(clean[4] | (clean[5] << 8), clean.length - 8, "the RIFF size is right");
});

test("only JPEG, PNG and WebP count as photos, by their bytes", () => {
  assert.equal(kindOf(jpeg()), "jpg");
  assert.equal(kindOf(bytes("GIF89a")), null);
  assert.equal(kindOf(bytes("<html><script>")), null);
  assert.equal(cleanPhoto("jpg", bytes([0xff, 0xd8, 0xff, 0xe0, 0, 40, 1])), null, "a cut-off JPEG");
});

test("a request's form brings up to 10 photos, each up to 15 MB", async () => {
  const form = (...files: Blob[]) => {
    const data = new FormData();
    data.append("other", "Add these to recess");
    data.append("photo", new File([], ""));
    for (const file of files) data.append("photo", file, "photo.jpg");
    return data;
  };
  const photo = new Blob([jpeg()]);
  const sent = await photosFrom(form(photo, photo));
  assert.ok("photos" in sent);
  assert.equal(sent.photos.length, 2, "the empty picker sends nothing");
  assert.ok(!text(sent.photos[0].bytes).includes("GPS"));
  assert.deepEqual(await photosFrom(form(...Array(11).fill(photo))), { error: "Send up to 10 photos at a time." });
  const error = async (data: FormData) => {
    const result = await photosFrom(data);
    return "error" in result ? result.error : "";
  };
  assert.match(await error(form(new Blob([new Uint8Array(MAX_PHOTO_BYTES + 1)]))), /too big/);
  assert.match(await error(form(new Blob(["<svg onload=alert(1)>"]))), /isn't a JPEG, PNG or WebP/);
});
