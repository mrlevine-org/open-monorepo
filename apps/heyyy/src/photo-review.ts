// Mr. Levine's check of a change's photos before it goes live (#637, ADR 0023). When an owner taps Make it live on a
// change that includes photos, heyyy texts him a one-time link to a private page: the photos full size, with their alt
// text, and OK or Not OK. Whoever holds the link can answer, once; heyyy keeps only the link's hash.
import { escape } from "./page.ts";
import type { Placement } from "./photos.ts";

// A link's secret: 32 random bytes, in the address's last part.
export function newReviewToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function reviewHash(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const REVIEW_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const reviewUrl = (token: string) => `https://heyyy.website/review/${token}`;

// The text to Mr. Levine: the site, how many photos, and the link. Never the owner's words or the owner.
export function reviewText(title: string, count: number, token: string): string {
  return `heyyy: ${count} photo${count === 1 ? "" : "s"} to check for ${title}\n${reviewUrl(token)}`;
}

// The page behind the link. Each photo is shown whole, with the alt text it will carry.
export function reviewBody(token: string, title: string, request: string, photos: Placement[], error = ""): string {
  const shown = photos
    .map(
      (photo, i) => `<li>
<img src="/review/${token}/photos/${escape(photo.file)}" alt="${escape(photo.alt ?? "")}">
<p>Photo ${i + 1} of ${photos.length}. Alt text: ${photo.alt ? `“${escape(photo.alt)}”` : "<strong>none</strong>"}</p>
</li>`,
    )
    .join("\n");
  return `<h1>Check the photos for ${escape(title)}</h1>
${error ? `<p role="alert" class="notice"><strong>That didn't work.</strong> ${escape(error)}</p>\n` : ""}<p class="muted">The owner asked: “${escape(request)}”</p>
<p>Look for any face a person could be recognized by, and any name. The site and its history are public.</p>
<ul class="review-photos">
${shown}
</ul>
<form method="post" action="/review/${token}">
<button type="submit" name="decision" value="ok">OK, put it live</button>
<button type="submit" name="decision" value="not-ok" class="quiet">Not OK</button>
</form>`;
}

export const REVIEW_HEADERS = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" };

export const DECLINED_MESSAGE = "Mr. Levine checked your photos and didn't approve them, so your change didn't go live and your site is the same as before. Please send your request again, with different photos or none.";
