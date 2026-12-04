// One thing per change (#175, ADR 0012): before changing anything, the AI splits a request into the separate
// changes it asks for. Each part becomes its own change; at most 3 run now, and the rest go to Up next (#176).
import { MAX_REQUEST } from "./change.ts";

// The real one is ai.ts; tests script it.
export interface SplitBrain {
  parts(request: string): Promise<unknown>;
}

export const MAX_PARTS = 3;
// More than this is a list to come back to, not a request; anything past it is dropped.
const MAX_KEPT = 10;

// The request's parts, in order. Whenever the AI can't say, or finds one thing, the owner's own words are the one
// part, so splitting never loses or rewords a request that didn't need it.
export async function splitRequest(brain: SplitBrain, request: string): Promise<string[]> {
  let raw: unknown;
  try {
    raw = await brain.parts(request);
  } catch (error) {
    console.error("Couldn't split request", error);
    return [request];
  }
  const parts = Array.isArray(raw)
    ? raw
        .filter((part): part is string => typeof part === "string")
        .map((part) => part.replace(/\s+/g, " ").trim())
        .filter((part) => part && part.length <= MAX_REQUEST)
        .slice(0, MAX_KEPT)
    : [];
  return parts.length > 1 ? parts : [request];
}
