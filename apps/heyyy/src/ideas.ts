// A site's next ideas (#171, ADR 0014): the options on the site page's click quiz. The AI gives 3 with every change;
// until it has, heyyy offers its own.
import type { Database } from "./auth.ts";
import { cleanOptions, type Option } from "./click-quiz.ts";

// Things heyyy can do today without facts only the owner knows: no photos, payments or made-up details.
export const FALLBACK_IDEAS: Option[] = [
  { label: "Make the welcome friendlier", description: "Warmer words at the top of your home page.", recommended: true },
  { label: "Add an About page", description: "A page that tells visitors who you are.", recommended: false },
  { label: "Change the colors", description: "Colors that feel more like you.", recommended: false },
];

export async function ideasFor(db: Database, name: string): Promise<Option[]> {
  const row = await db.prepare("SELECT ideas FROM sites WHERE name = ?").bind(name).first<{ ideas: string | null }>();
  if (!row?.ideas) return FALLBACK_IDEAS;
  try {
    return cleanOptions(JSON.parse(row.ideas)) ?? FALLBACK_IDEAS;
  } catch {
    return FALLBACK_IDEAS;
  }
}

export async function saveIdeas(db: Database, name: string, ideas: Option[]): Promise<void> {
  await db.prepare("UPDATE sites SET ideas = ? WHERE name = ?").bind(JSON.stringify(ideas), name).run();
}
