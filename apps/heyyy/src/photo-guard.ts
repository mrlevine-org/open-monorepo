// Holds a photo that shows a face or a name before it can go live (#633, ADR 0023). The repo is public and keeps
// everything forever, so a vision model answers two questions about each photo when it arrives. Anything but a clear "no" to both holds it, an error included: a held photo is never listed or sent to the
// request Action, so the agent can't place it, the preview can't show it and Make it live can't commit it.
import type { Ai } from "./ai.ts";
import { base64 } from "./alt-text.ts";
import { CONTENT_TYPES, type Photo, type PhotoKind, type PhotoStore, photosPrefix } from "./photos.ts";

// Not the alt text model: on Mrs. Levine's real photos (2026-12-14) Llama 4 Scout passed classroom photos with masked
// faces seen from above, and Mistral Small 3.1 held them. It also holds some blurred faces: friction, never a leak.
export const GUARD_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";

export type Verdict = { ok: true } | { held: "face" | "name" | "unsure" };
export type Guard = (bytes: Uint8Array, kind: PhotoKind) => Promise<Verdict>;

const SYSTEM = `You check photos before they go on a public website, to protect children's privacy. Answer with JSON only: {"face": true or false, "name": true or false}.
First look at every person in the photo, including small ones at the edges and in the background.
"face" is true if anyone could be recognized by someone who knows them: enough of their eyes, nose or mouth shows to tell who it is, even if the face is small, seen from the side, at the edge of the photo, or partly covered by a mask or glasses. It is false when no one's face shows that much: only hands, arms, bodies, feet, the top or back of a head, hair, or a face turned away or blurred.
"name" is true if anyone's name can be read: a name tag, a name on a paper, a journal or a whiteboard, a cubby or desk label. A book title, a brand or a printed sign is not a name.
If you are not sure whether someone could be recognized, answer true.`;

// The vision model's answer, read strictly: only {"face": false, "name": false} clears a photo.
export function visionGuard(ai: Ai): Guard {
  return async (bytes, kind) => {
    const output = (await ai.run(GUARD_MODEL, {
      max_tokens: 40,
      temperature: 0,
      messages: [
        { role: "system", content: SYSTEM },
        {
          role: "user",
          content: [
            { type: "text", text: "Check this photo." },
            { type: "image_url", image_url: { url: `data:${CONTENT_TYPES[kind]};base64,${base64(bytes)}` } },
          ],
        },
      ],
    })) as { choices?: { message?: { content?: string | null } }[]; response?: string };
    return verdictFrom(output.choices?.[0]?.message?.content ?? output.response ?? "");
  };
}

export function verdictFrom(raw: string): Verdict {
  try {
    const answer = JSON.parse(/\{[^{}]*\}/.exec(raw)?.[0] ?? "") as { face?: unknown; name?: unknown };
    if (typeof answer.face !== "boolean" || typeof answer.name !== "boolean") return { held: "unsure" };
    if (answer.face) return { held: "face" };
    if (answer.name) return { held: "name" };
    return { ok: true };
  } catch {
    return { held: "unsure" };
  }
}

// Every photo of a request checked at once, keyed by its file name ("1.jpg"). A check that fails holds its photo.
export async function checkPhotos(guard: Guard, photos: Photo[]): Promise<Record<string, Verdict>> {
  const verdicts = await Promise.all(photos.map((photo) => guard(photo.bytes, photo.kind).catch((): Verdict => ({ held: "unsure" }))));
  return Object.fromEntries(photos.map((photo, i) => [`${i + 1}.${photo.kind}`, verdicts[i]]));
}

const checksKey = (request: string) => `${photosPrefix(request)}checks.json`;

export async function saveChecks(store: PhotoStore, request: string, checks: Record<string, Verdict>): Promise<void> {
  await store.put(checksKey(request), new TextEncoder().encode(JSON.stringify(checks)), "application/json");
}

// A request's verdicts. Missing or unreadable means nothing is clear.
export async function checksOf(store: PhotoStore, request: string): Promise<Record<string, Verdict>> {
  const saved = await store.get(checksKey(request));
  if (!saved) return {};
  const checks = await new Response(saved.body).json().catch(() => ({}));
  return checks && typeof checks === "object" ? (checks as Record<string, Verdict>) : {};
}

export function isClear(verdict: Verdict | undefined): boolean {
  return !!verdict && "ok" in verdict && verdict.ok === true;
}

// What the owner reads about a held photo, by its number.
export function heldNote(n: number, verdict: Verdict | undefined): string {
  const why = verdict && "held" in verdict && verdict.held === "face" ? "shows a face" : verdict && "held" in verdict && verdict.held === "name" ? "shows someone's name" : "couldn't be checked";
  return `Photo ${n} ${why}, so heyyy left it out of your change.`;
}
