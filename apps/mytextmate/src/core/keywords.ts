// Carrier keywords, answered without the AI so the answer is always the same.
// A keyword is the whole text, ignoring case, spaces and a trailing "." or "!", the way carriers match them.
// Includes the standard toll-free keywords plus legacy MyTextMate's French ones (ARRET, NONARRET).

export type Keyword = "stop" | "start" | "help";

const KEYWORDS: Record<Keyword, string[]> = {
  stop: ["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "revoke", "optout", "opt out", "arret", "arrêt"],
  start: ["start", "unstop", "nonarret"],
  help: ["help", "info"],
};

export function keywordOf(body: string): Keyword | undefined {
  const text = body.trim().toLowerCase().replace(/[.!]+$/, "");
  return (Object.keys(KEYWORDS) as Keyword[]).find((keyword) => KEYWORDS[keyword].includes(text));
}

// PAUSE stops the daily list until RESUME (Mr. Levine, 2026-12-12, #527), without the AI. "Pause" may go on to say what
// or how long ("pause updates until further notice"), but not name something else ("pause the gym membership" is a to-do).
const PAUSE = /^\W*(please\s+|pls\s+|can you\s+|could you\s+)?pause(\s+(my|all|it|everything|updates?|lists?|texts?|messages?|daily|mytextmate|for|until|till|til)\b[\s\S]*)?[.!]*$/i;
const RESUME = /^\W*(please\s+|pls\s+)?(resume|unpause)(\s+(my|updates?|lists?|texts?|messages?|daily)\b[\s\S]*)?[.!]*$/i;

export function pauseWordOf(body: string): "pause" | "resume" | undefined {
  const text = body.trim();
  return PAUSE.test(text) ? "pause" : RESUME.test(text) ? "resume" : undefined;
}

// A one-word text one letter away from STOP ("SYOP", "STPO", "STP"): a typed letter wrong, missing, extra, or two side
// by side swapped. It gets "Did you mean STOP?" and changes nothing (Mr. Levine, 2026-11-12, after one got silence).
// Real words that close ("shop", "step", "top") are left to the AI as ordinary texts.
const NOT_TYPOS = new Set(["atop", "shop", "slop", "sop", "step", "stomp", "stoop", "stow", "swop", "top"]);
export const STOP_TYPO_TEXT = "Did you mean STOP? Reply STOP to opt out.";

export function isStopTypo(body: string): boolean {
  const text = body.trim().toLowerCase().replace(/[.!]+$/, "");
  return /^[a-z]{3,5}$/.test(text) && text !== "stop" && !NOT_TYPOS.has(text) && oneEditApart(text, "stop");
}

// One substitution, insertion, deletion, or swap of two letters side by side.
export function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const diff = [...a].flatMap((letter, i) => (letter === b[i] ? [] : [i]));
    return diff.length === 1 || (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]);
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return [...long].some((_, i) => long.slice(0, i) + long.slice(i + 1) === short);
}
