// Drafts a photo's alt text with a Workers AI vision model (ADR 0023): what the photo shows, for people who can't see
// it. The rules come from checking mrslevine's 155 drafts (#489): no one named, no faces, looks or clothes, and no
// judging or quoting a child's spelling.
import type { Ai } from "./ai.ts";

export const VISION_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const MAX_ALT = 150;

const SYSTEM = `You write alt text for photos on a small website, for people who can't see them. One plain sentence, under 125 characters, no "image of" or "photo of". Say what matters: the objects and the activity. Quote printed text, like a book title or a sign, when it matters.
Never name or guess who anyone is, and never describe a person's face, looks, clothes, age or race; say "a student", "students" or "a person". Don't guess what you can't see.
Handwriting by a child is private: never copy its words or its spelling, and never say whether it's right. Say only what it's about, like "A student's writing about bats." or "A student writes a sentence about an airplane."`;

const TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;

interface Completion {
  choices?: { message?: { content?: string | null } }[];
  response?: string;
}

// The draft, or "" when the model has nothing usable: the agent then writes one from the owner's words.
export async function draftAlt(ai: Ai, bytes: Uint8Array, kind: keyof typeof TYPES, context: string): Promise<string> {
  const output = (await ai.run(VISION_MODEL, {
    max_tokens: 100,
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: [
          { type: "text", text: `Write the alt text for this photo. The owner sent it with this request: "${context.slice(0, 500)}"` },
          { type: "image_url", image_url: { url: `data:${TYPES[kind]};base64,${base64(bytes)}` } },
        ],
      },
    ],
  })) as Completion;
  return cleanAlt(output.choices?.[0]?.message?.content ?? output.response ?? "");
}

// One line that's safe inside Markdown's ![...] and an HTML attribute.
export function cleanAlt(raw: string): string {
  let alt = raw.replace(/\s+/g, " ").trim().replace(/^["'“]+|["'”]+$/g, "");
  alt = alt.replace(/^(an? )?(image|photo|picture)( of| shows| showing)?\s+/i, "");
  alt = alt.replace(/"/g, "'").replace(/\[/g, "(").replace(/\]/g, ")").replace(/[<>]/g, "");
  if (alt.length > MAX_ALT) alt = `${alt.slice(0, alt.lastIndexOf(" ", MAX_ALT))}.`;
  return alt ? alt.charAt(0).toUpperCase() + alt.slice(1) : "";
}

export function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
