// Copied from the old app (src/core/plainText.ts) unchanged.
// Smart encoding, like Telnyx's (decided 2026-10-28): lookalike characters become plain ones before a text goes out.
// One non-ASCII character makes a whole text UCS-2, 67 characters a segment instead of 153, and iPhones type curly
// quotes on their own ("Kemari’s dad"). Every text goes out in plain ASCII, no exceptions (Mr. Levine, 2026-11-02,
// after an emoji in a Canvas title made a list 11 segments and AT&T refused it as too long): accented letters lose
// their accents ("José" is "Jose"), and emoji and anything else with no plain form are dropped.

const LOOKALIKES: [RegExp, string][] = [
  [/[‘’‚‛′´]/g, "'"], // curly single quotes, prime, an acute accent used as one
  [/[“”„‟″«»]/g, '"'], // curly double quotes, double prime, guillemets
  [/[‐-―−]/g, "-"], // hyphens, en and em dashes, minus
  [/[•‣⁃∙◦·]/g, "-"], // bullets
  [/⁄/g, "/"], // fraction slash
  [/[​-‍⁠﻿]/g, ""], // zero-width characters
  [/ß/g, "ss"], // letters with no accent to strip
  [/Æ/g, "AE"],
  [/æ/g, "ae"],
  [/Œ/g, "OE"],
  [/œ/g, "oe"],
  [/Ø/g, "O"],
  [/ø/g, "o"],
  [/Đ/g, "D"],
  [/đ/g, "d"],
  [/Ł/g, "L"],
  [/ł/g, "l"],
];

// Emoji and the pieces they're built from: skin tones, the variation selector that turns "☺" into an emoji, and the
// joiner that glues family emoji together.
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu;

export function plainText(text: string): string {
  let plain = text;
  for (const [pattern, replacement] of LOOKALIKES) plain = plain.replace(pattern, replacement);
  // Then NFKC: "…" becomes "...", odd spaces and fullwidth letters become plain ones, "½" becomes "1/2" (via the
  // fraction slash, so it runs once more). NFD then splits "é" into "e" and its accent, and the accent goes.
  plain = plain.normalize("NFKC").replace(/⁄/g, "/");
  const ascii = plain.replace(EMOJI, "").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\x00-\x7F]/g, "");
  if (ascii === plain) return plain;
  // A dropped emoji leaves no double space or space at a line's end ("Plz 😜 (COM 3014)" is "Plz (COM 3014)").
  return ascii.replace(/ {2,}/g, " ").replace(/ +$/gm, "").replace(/^ +/gm, "");
}

// Saved names and titles are plain too (Mr. Levine, 2026-11-02), so what's stored is what's texted. A title with
// nothing plain in it ("🎂") becomes `empty`.
export function plainLine(text: string, empty: string): string;
export function plainLine(text: string | null, empty: null): string | null;
export function plainLine(text: string | null, empty: string | null): string | null {
  return (text && plainText(text).trim()) || empty;
}
