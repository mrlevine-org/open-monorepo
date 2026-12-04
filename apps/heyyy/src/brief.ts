// The site's brief, AGENTS.md (ADRs 0011 and 0013): helpers that change one section and keep the rest as it is.
import type { Option } from "./click-quiz.ts";

// Replaces a "## <heading>" section's body, or adds the section before the first other one.
export function withSection(brief: string, heading: string, body: string): string {
  const section = `## ${heading}\n\n${body}\n`;
  const start = new RegExp(`^## ${heading}\\n`, "m");
  if (start.test(brief)) {
    return brief.replace(new RegExp(`^## ${heading}\\n[\\s\\S]*?(?=^## |(?![\\s\\S]))`, "m"), `${section}\n`).replace(/\n+$/, "\n");
  }
  const firstSection = brief.search(/^## /m);
  if (firstSection === -1) return `${brief.replace(/\n+$/, "")}\n\n${section}`;
  return `${brief.slice(0, firstSection)}${section}\n${brief.slice(firstSection)}`;
}

// The Ideas section: one line each, the recommended one first.
export function ideasSection(ideas: Option[]): string {
  return ideas.map((idea) => `- ${idea.label}${idea.description ? `: ${idea.description}` : ""}`).join("\n");
}

// The Up next section: one line each, oldest first; a placeholder when nothing waits.
export function upNextSection(items: string[]): string {
  return items.length ? items.map((item) => `- ${item}`).join("\n") : "(Extra parts of requests, waiting their turn.)";
}
