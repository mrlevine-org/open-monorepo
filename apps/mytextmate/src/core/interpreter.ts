import type { Action } from "./actions";

// An event the user might be referring to, e.g. "dentist moved to wed".
export interface KnownEvent {
  id: string;
  title: string;
  localDateTime: string | null; // "YYYY-MM-DDTHH:mm" in the user's time zone, or null for a to-do
  done: boolean;
  repeat?: string; // a repeat rule (see repeats.ts), e.g. "daily" for a habit
  allDay?: true; // a date with no time; localDateTime is 23:59 that day
}

// What an interpreter needs to resolve words like "tues" or "the essay".
export interface InterpreterContext {
  localNow: Date; // fields read as the user's local wall-clock time (see time.ts)
  events: KnownEvent[];
  previous?: { text: string; reply: string }; // the user's last text and its reply, if recent enough to be followed up
  lastSent?: string; // the last text MyTextMate sent them since, like their list or a reminder, if it's not that reply (#748)
}

// What the interpreter made of a text. `aiResponse` holds the AI's raw answer when any of it couldn't be used,
// so /reflect can show why a text was missed. `chitChat` marks a text that needs no reply ("ok", "thanks").
// `alreadySaved` lists the IDs of events the text only repeats, so the reply can say they're already there.
// `howTo` marks a question about using MyTextMate ("how do I change my settings?"), which gets the how-to reply.
// `passed` is below.
export interface Interpretation {
  actions: Action[];
  aiResponse?: string;
  chitChat?: true;
  howTo?: true;
  alreadySaved?: string[];
  // Local dates ("YYYY-MM-DD") of events left off because their month and day passed in the last 2 months, so the reply
  // can say so ("Fri, Nov 13 already passed, so I left it off.", reflect 2026-11-15).
  passed?: string[];
}

// An interpreter is an AI that turns messy text into a list of actions (empty if it can't sort it).
// Add a new AI provider as an integration that implements this interface.
export interface Interpreter {
  name: string;
  interpret(text: string, context: InterpreterContext): Promise<Interpretation>;
}
