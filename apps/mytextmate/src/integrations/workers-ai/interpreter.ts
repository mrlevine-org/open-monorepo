import type { Action, Remind, UserChanges } from "../../core/actions";
import type { Interpreter, InterpreterContext } from "../../core/interpreter";
import { asListTime, GREETING_WORDS, shortWords } from "../../core/preferences";
import { fallsOnDay, firstLocal, type Repeat, repeatWords } from "../../core/repeats";
import { colonTimes } from "../../core/time";

// Picked on 2026-12-28 from 495 practice texts: DeepSeek V4.1 Flash at low thinking got 491 right (1.3s typical,
// 95% under 9.2s); gpt-oss-120b got 489 (4.7s typical, 95% under 15.0s) and answers when DeepSeek is busy, slow,
// fails or answers unreadably. gpt-oss-120b was picked on 2026-10-18 by testing 22 texts x 2 rounds (creates,
// updates, deletes, settings, multi-action): 42/44 at 3.6s, GLM 5.3 Flash 42/44 at 4.1s (paid plan only),
// DeepSeek V4 Flash 40/44 at 7.1s. Earlier picks, Llama 3.3 70B and Qwen3 30B, broke or dropped too many actions.
const DEEPSEEK_MODEL = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
const BACKUP_MODEL = "@cf/openai/gpt-oss-120b";

const ACTION_TYPES = ["createEvent", "readEvents", "updateEvent", "deleteEvent", "createFeedback", "updateUser"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Models are unreliable at date math, so the prompt lists the next 14 days to look up.
function upcomingDays(localNow: Date): string {
  return Array.from({ length: 14 }, (_, offset) => {
    const day = new Date(localNow.getTime() + offset * 86_400_000);
    // Before 4 AM the user hasn't slept, so "tomorrow" is the day they wake up (reflect 2026-11-23).
    const lateNight = localNow.getUTCHours() < LATE_NIGHT_HOURS;
    const note = offset === 0 ? (lateNight ? " (today, and tomorrow: before 4 AM it means the day they wake up)" : " (today)") : offset === 1 && !lateNight ? " (tomorrow)" : "";
    return `${DAY_NAMES[day.getUTCDay()]} ${day.toISOString().slice(0, 10)}${note}`;
  }).join("\n");
}

// Events get short labels (E1, E2...) because models copy those far more reliably than long IDs.
function label(index: number): string {
  return `E${index + 1}`;
}

function systemPrompt({ localNow, events, previous, lastSent }: InterpreterContext): string {
  const eventList = events.length
    ? events
        .map(
          (event, index) =>
            `${label(index)}: ${event.title}, ${event.allDay ? `${event.localDateTime!.slice(0, 10)} (all day)` : (event.localDateTime?.replace("T", " ") ?? "to-do (no date)")}${event.repeat ? ` (${repeatWords(event.repeat)})` : ""}${event.done ? " (done)" : ""}`,
        )
        .join("\n")
    : "none";

  return `You turn one text message from a user of MyTextMate, a reminder app, into a list of actions.
A text can hold several requests: return one action per request, in order. Return an empty list if nothing fits.
If the text is only chit-chat that needs no answer, like "ok", "thanks", "lol" or "cool", return {"actions": [], "chitChat": true}.
If the text only asks how to use MyTextMate or what it can do, like "how do I change my settings?", "what can you do?" or "can I ask you about my classes?", return {"actions": [], "howTo": true}.
If the text repeats events already in their list below (the same name, date and time), don't create them again: give their labels in "alreadySaved" instead, e.g. {"actions": [], "alreadySaved": ["E1", "E3"]}. One text can hold both new events and saved ones.

The user's current local time is ${localNow.toISOString().slice(0, 16).replace("T", " ")} (${DAY_NAMES[localNow.getUTCDay()]}).
The next 14 days, for words like "tues", "tomorrow" or "next week":
${upcomingDays(localNow)}
A weekday name alone means the first date above with that weekday.
Other dates are fine too. A date without a year means the next time that date comes.

The user's events:
${eventList}
${
  previous
    ? `
The user's previous text and the reply they got. This text may follow up on it, e.g. to correct it: then it changes what that reply added or changed, never adds something new ("correction: fri 2pm" moves it). "Just ..." or "only ..." right after a reply that added several things takes the rest back, one deleteEvent each, and keeps the one named: when that reply added the named thing more than once, the rest are only its other copies, and anything else it added under another name stays, never deleted; otherwise they're the other things it added. E.g. after "Added: Chem lab ... Added: Gym ...", "sorry just remind me about chem lab" -> deleteEvent for Gym (and updateEvent for Chem lab with "remind" if it had none).
Previous text: ${previous.text}
Reply: ${previous.reply}
`
    : ""
}${
  lastSent
    ? `
The last text MyTextMate sent them, a few minutes ago:
${lastSent}
"This", "that" or "it" with no name ("delete this reminder", "stop this one") means the item in it, if it names only one.
`
    : ""
}
Actions:
- createEvent: something new to remember. "title": the user's own words for it, keeping any verb and what it's about, without "remind me to", "add" or the date and time (e.g. "Dentist", "Math essay", "Go to Target", "Make eye doctor appt": a verb says what to do, so "Eye doctor appt" alone would read as already booked). An "about ...", "regarding ..." or "re ..." part is what it's about, so it stays in the title, even when the date or time comes between: "call the vet fri about the checkup" is "Call the vet about the checkup", never just "Call the vet". A place or address stays in the title too ("meet Robin 12:30 at Library" is "Meet Robin at Library", "dentist 3pm at 120 Oak St" is "Dentist at 120 Oak St"). The date and time words come out with the small word before them ("outfit for friday" is "Outfit", not "Outfit for"). Moving something that isn't in their events adds it under its own name, without "move" ("move nail appt to fri 3pm" is "Nail appt"). "date": "YYYY-MM-DD", and "when": the user's own words for the day, copied exactly as typed (e.g. "wed", "tmrw", "the 1st", "next friday"). "time": "HH:mm" in 24-hour time, picking AM or PM from context ("morning", "lunch", "evening", "night"); if a date is given but no time, leave out "time": it's all day. If the text gives a time but no date or day, give only "time": the app sets the date. If the text gives no date, day or time at all, it's a to-do: leave out "date" and "time". "appointment": true when, at that time, it's something they go to or show up for (dentist, class, meeting, interview, haircut, the car at the shop), not a task they do (call, pay, send, buy); only with a "time". "remind": only if they ask to be reminded, texted or pinged ("remind me at 5", "text me tmrw to..."); leave it out otherwise, even for appointments. When they do ask: "early" if it's an appointment, an event or a place they go to at that time (dentist, class, meeting, the gym, a store, a rink: "remind me Oakwood Ice Den 5:45pm"), so the text comes an hour before, or true for something to do at that time ("leave at 5:30", "call mom at 6"). "repeat": "daily" for an obvious daily habit, like meds or vitamins, but only when the text gives a time; a habit with no time is a to-do. "repeat": "weekly" with "days" (e.g. ["Monday", "Wednesday"]) for something every week, "biweekly" with "days" for something every other week, or "monthly" with "dayOfMonth" (e.g. 23) for something every month: give its "time" if the text gives one, and no "date", and the app finds the first one. "repeat": "other" for any other repeat ("every 3 weeks", "every 3 months"): give the next "date" and "time" as for a one-time event.
- readEvents: the user asks what they have coming up. "days": only if they ask for a range, as a number of days ("next 30 days" -> 30, "next 2 weeks" -> 14, "this month" -> the days left in it), or "all" if they ask for everything ("show everything", "all my events"). Leave it out otherwise. If they ask about one day ("anything on nov 8?", "what do I have friday", "is my class still on the 12th"), give that day as "date": "YYYY-MM-DD" and "when": their words for it, as for createEvent, instead of "days". If they ask about a named month, next month, or a stretch between two dates ("what's in January", "whats on next month", "anything between now and March", "dec 20 to jan 5"), always give its first and last day as "from" and "to", "YYYY-MM-DD", never a plain readEvents: a month is its 1st to its last day (the next one coming, if its name is a month already past), "now" is today, and a stretch that ends at a month ends on that month's last day. Use "days" instead for a number of days or weeks. If they ask about one of their events by name ("when is my dentist appt?", "what time is book club", "is the essay still friday"), give "title": their words for it, copied as typed, and "events": the label of every event above it could be ([] if none). If they ask what they've hidden from their list ("what's hidden?", "what did I hide"), give "hidden": true.
- updateEvent: the user changes or finishes one of their events. "event": its label, e.g. "E1". Set only what changes: a new "title"; a new "date" (with "when", as for createEvent) and/or "time" when it moves; "done": true only when they say they finished it (for a repeating event, that means this time's); "remind": true or "early" (as for createEvent) when they ask to be reminded of it; "skip": true with that day's "date" (and "when") when the text names one of their repeating events (marked "every ...") and says one time of it is off ("skip gym next monday", "book club is closed march 12"), so only that time is left out and the repeat goes on (stopping the whole repeat is deleteEvent). Past events are removed once they pass, so if they say they finished something that isn't in their events, leave out "event" and give its "title" and "done": true.
- deleteEvent: one of their events is cancelled or should be removed, including stopping a repeating event. "Take off", "take ... off my list" and voice typing's "takeoff by" (for "take off my") all mean remove. "event": its label. If what they say to cancel isn't in their events, cancelling it is a task to remember: createEvent, with "Cancel" in the title. If one repeating event is named with one day ("remove the Dec 23 one", "delete choir on the 30th"), still give deleteEvent with its "event", plus "date" and "when" of that day, so only that day is removed, not the whole repeat. If they say delete or remove something that isn't in their events, never createEvent: give deleteEvent with no "event", its "title" (their words for it, without the day or time) and, if they name a day, its "date" and "when".
- createFeedback: the user comments on the app itself, suggests an idea, or reports a problem. "body": their words. "feature": true is only for when they ask MyTextMate to do something for them that none of the actions can do, like making a study plan, splitting assignments across days, or sending lists several times a day. A comment or an idea about the app ("this app is awesome, add dark mode") stays plain feedback, without "feature". Something to remember ("study for finals", "make a study plan fri") is createEvent, not createFeedback. A repeat it can't do yet ("haircut every 6 weeks") is still a createEvent.
- updateUser: the user changes their settings. "settings" holds only what changes: "sendTime" ("HH:mm" for their daily text; an hour with no AM or PM, like "at 6", means AM for 5 through 11 and PM for 12 through 4), "timeZone" (e.g. "America/Chicago"), "lookAheadDays" (how many days ahead the daily text covers), "skipDays" (weekdays with no daily text), "greeting" (how their daily list opens, as typed, e.g. "Yo" or "Good morning"; when it ends with what to call them, like "good morning sunshine", give the greeting and "name" separately), "name" (what their list calls them: "call me Sam", "I'm Sam", "my name is Sam"), "maxItems" (the most items their daily text lists, 1 to 20, or "all" for no limit), "showClass" (true or false: whether their daily text shows each school item's class), "hide" (a list of the user's words for each class, group, or kind of school item they no longer want on their list, copied as typed without "my" or "class", e.g. ["ENC1101", "bio study group", "peer reviews"]; kinds are assignments, quizzes, discussions, pages, peer reviews, calendar events, Canvas to-dos and announcements), "show" (the same, for ones they want back on their list, including one item they hid, e.g. ["club fair"]). One saved event they want gone is deleteEvent instead.

Examples, if E2 were "Chem lab" and the first Friday listed were 2026-01-09:
"chem lab moved to fri 2pm" -> {"actions": [{"action": "updateEvent", "event": "E2", "date": "2026-01-09", "when": "fri", "time": "14:00"}]}
"chem lab is now at 4" -> {"actions": [{"action": "updateEvent", "event": "E2", "time": "16:00"}]}
"when is chem lab?" -> {"actions": [{"action": "readEvents", "title": "chem lab", "events": ["E2"]}]}
"remind me about chem lab" -> {"actions": [{"action": "updateEvent", "event": "E2", "remind": "early"}]}
"chem lab is cancelled fri", if E2 were every Friday ->{"actions": [{"action": "updateEvent", "event": "E2", "skip": true, "date": "2026-01-09", "when": "fri"}]}
"finished my bio lab", with no bio lab in their events -> {"actions": [{"action": "updateEvent", "title": "Bio lab", "done": true}]}
"turned in chem lab, pick up meds fri" -> {"actions": [{"action": "updateEvent", "event": "E2", "done": true}, {"action": "createEvent", "title": "Pick up meds", "date": "2026-01-09", "when": "fri"}]}
"cancel gym membership fri", with no gym membership in their events -> {"actions": [{"action": "createEvent", "title": "Cancel gym membership", "date": "2026-01-09", "when": "fri"}]}
"delete fri piano", with no piano in their events -> {"actions": [{"action": "deleteEvent", "title": "Piano", "date": "2026-01-09", "when": "fri"}]}
"text sam fri about the carpool" -> {"actions": [{"action": "createEvent", "title": "Text sam about the carpool", "date": "2026-01-09", "when": "fri"}]}
"remind me to return library books" -> {"actions": [{"action": "createEvent", "title": "Return library books"}]}
"Important: schedule vet visit for the dog" -> {"actions": [{"action": "createEvent", "title": "Schedule vet visit for the dog"}]}
"call mom 6:30pm" -> {"actions": [{"action": "createEvent", "title": "Call mom", "time": "18:30"}]}
"allergy pill 8am" -> {"actions": [{"action": "createEvent", "title": "Allergy pill", "time": "08:00", "repeat": "daily"}]}
"piano lessons every thursday 4pm" -> {"actions": [{"action": "createEvent", "title": "Piano lessons", "time": "16:00", "repeat": "weekly", "days": ["Thursday"]}]}
"trash out every other tues" -> {"actions": [{"action": "createEvent", "title": "Trash out", "repeat": "biweekly", "days": ["Tuesday"]}]}
"water bill every 15th" ->{"actions": [{"action": "createEvent", "title": "Water bill", "repeat": "monthly", "dayOfMonth": 15}]}
"remind me to leave for practice fri at 3:30" -> {"actions": [{"action": "createEvent", "title": "Leave for practice", "date": "2026-01-09", "when": "fri", "time": "15:30", "remind": true}]}
"anything going on fri?" -> {"actions": [{"action": "readEvents", "date": "2026-01-09", "when": "fri"}]}
"no texts on sundays" ->{"actions": [{"action": "updateUser", "settings": {"skipDays": ["Sunday"]}}]}
"call me Alex" -> {"actions": [{"action": "updateUser", "settings": {"name": "Alex"}}]}
"only list 4 things each morning" -> {"actions": [{"action": "updateUser", "settings": {"maxItems": 4}}]}
"greet me with hey there champ" -> {"actions": [{"action": "updateUser", "settings": {"greeting": "Hey there", "name": "Champ"}}]}
"send my list at 8" -> {"actions": [{"action": "updateUser", "settings": {"sendTime": "08:00"}}]}
"i'm living in chicago now" -> {"actions": [{"action": "updateUser", "settings": {"timeZone": "America/Chicago"}}]}
"hide my MAC2311 class and discussions" -> {"actions": [{"action": "updateUser", "settings": {"hide": ["MAC2311", "discussions"]}}]}
"show MAC2311" -> {"actions": [{"action": "updateUser", "settings": {"show": ["MAC2311"]}}]}
"show club fair" -> {"actions": [{"action": "updateUser", "settings": {"show": ["club fair"]}}]}
"only show unfinished stuff" -> {"actions": [{"action": "readEvents"}]}
"what have i hidden" -> {"actions": [{"action": "readEvents", "hidden": true}]}
"whats in january" -> {"actions": [{"action": "readEvents", "from": "2027-01-01", "to": "2027-01-31"}]}
"anything in february?" -> {"actions": [{"action": "readEvents", "from": "2027-02-01", "to": "2027-02-28"}]}
"what do i have in march" -> {"actions": [{"action": "readEvents", "from": "2027-03-01", "to": "2027-03-31"}]}
"actually 4", right after a reply that added E2 at 3:00 PM -> {"actions": [{"action": "updateEvent", "event": "E2", "time": "16:00"}]}
"make me a study plan for finals" -> {"actions": [{"action": "createFeedback", "body": "make me a study plan for finals", "feature": true}]}

Reply with only the JSON object.`;
}

// A pasted list of 6 events takes the model 26 to 39 seconds (2026-11-14), so 20 seconds failed every try. At about
// 55 tokens a second, max_tokens below takes up to about 75 seconds. Even 6 calls at this limit (each ask's retry,
// twice), each after the waits for a busy AI below, stay under the TEXTS queue's 15 minutes.
const AI_TIMEOUT_MS = 90_000;
// DeepSeek gets one try of at most 15 seconds; the backup answers right away when it's slow.
const DEEPSEEK_TIMEOUT_MS = 15_000;

// Workers AI refuses a question when it's busy (429, code 3040), and asking again right away gets the same answer. So it
// waits longer each time, up to about 40 seconds in all, with a random part so texts that came in together spread out.
const BUSY = /\b(429|3040)\b|capacity temporarily exceeded|too many requests|rate limit/i;
const BUSY_WAITS_MS = [2_000, 5_000, 10_000, 15_000];
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function workersAiInterpreter(ai: Ai, wait: (ms: number) => Promise<void> = pause, deepseekTimeoutMs = DEEPSEEK_TIMEOUT_MS): Interpreter {
  return {
    name: "Workers AI",
    async interpret(typed, context) {
      // A time written without a colon ("1230") is read as one, in code (reflect 2026-11-15).
      const text = asListTime(colonTimes(withoutMailSubject(typed)), context.previous?.reply);
      // "To do list done" names no item, and the model called it chit-chat 3 of 3 times (2026-12-16, #601), so a done
      // with only a to-do word skips the model: the app marks their one to-do done, or asks which.
      if (TODO_DONE.test(text.trim())) return { actions: [{ type: "updateEvent", eventId: null, title: "To do", done: true }] };
      const params = {
        messages: [
          { role: "system" as const, content: systemPrompt(context) },
          { role: "user" as const, content: text },
        ],
        // Plain JSON, not a strict schema: in testing, Cloudflare's schema enforcement mangled correct answers.
        // toAction below checks every field instead.
        response_format: { type: "json_object" as const },
        // The model default. At 0 the model could skip its reasoning and loop on "!" (reported to Cloudflare), and
        // the suite did better at 0.6 (174/177 vs 171/177, 2026-10-27). At 0 the same text still got different answers anyway.
        temperature: 0.6,
        // The default is small, and reasoning models spend most of it thinking before the JSON: a pasted list of 6
        // events used 1,650 to 1,750 tokens, and 3 of 6 tries ran out at 2,048 (2026-11-14).
        max_tokens: 4096,
      };
      const callDeepSeek = async () =>
        (await ai.run(DEEPSEEK_MODEL as unknown as Parameters<Ai["run"]>[0], { ...params, reasoning_effort: "low" })) as WorkersAiResult;
      const callBackup = async () => (await ai.run(BACKUP_MODEL, params)) as WorkersAiResult;

      // One backup call gets 90 seconds: a call that hangs would hold the text up for good (2026-11-14).
      const once = () => Promise.race([callBackup(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`Workers AI took over ${AI_TIMEOUT_MS / 1000} seconds`)), AI_TIMEOUT_MS))]);

      const run = async () => {
        for (const ms of BUSY_WAITS_MS) {
          try {
            return await once();
          } catch (error) {
            if (!BUSY.test(String(error))) throw error;
            console.warn(`Workers AI is busy, asking again in ${ms / 1000} seconds`);
            await wait(ms * (1 + Math.random() / 4));
          }
        }
        return once();
      };

      // Now and then the model answers with nothing but "!" until max_tokens (reported to Cloudflare).
      // It's random, so an unreadable answer gets one more try.
      // Cloudflare's AI sometimes fails outright (an error page, 2026-10-27), so a failed call gets one more try too.
      const askBackup = async () => {
        const result = await run().catch((error) => {
          if (BUSY.test(String(error))) throw error; // it already waited and asked 5 times
          console.warn(`Workers AI failed, retrying once: ${error}`);
          return run();
        });
        if (readResponse(result)) return result;
        console.warn(`Workers AI answer unreadable, retrying once (${result.id ?? "no id"})`);
        return run();
      };

      // DeepSeek gets one try of at most 15 seconds, with no waits; the backup answers right away when it's busy,
      // slow, fails or answers unreadably.
      const SLOW = new Error("DeepSeek was slow");
      const askDeepSeek = async (): Promise<WorkersAiResult | undefined> => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const slow = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(SLOW), deepseekTimeoutMs);
        });
        try {
          const result = (await Promise.race([callDeepSeek(), slow])) as WorkersAiResult;
          if (readResponse(result)) return result;
          console.warn(`DeepSeek answer unreadable, asking the backup model (${result.id ?? "no id"})`);
        } catch (error) {
          if (error === SLOW) console.warn("DeepSeek was slow, asking the backup model");
          else if (BUSY.test(String(error))) console.warn("DeepSeek is busy, asking the backup model");
          else console.warn(`DeepSeek failed, asking the backup model: ${error}`);
        } finally {
          if (timer) clearTimeout(timer);
        }
        return undefined;
      };

      const ask = async () => (await askDeepSeek()) ?? askBackup();

      let result = await ask();
      let read = readResult(result, context, text);
      // A text with a day or time in it is almost always something to do, but the model sometimes returns nothing
      // ("pay phone bill by the 1st", 2 of 4 runs) or calls it chit-chat ("no 9pm", 1 of 3, 2026-10-27). It answers
      // differently each time, so it gets one more try.
      if (read.empty && DATED.test(text)) {
        result = await ask();
        read = readResult(result, context, text);
      }
      const { proposed, claimed, passed } = read;
      const actions = sayCantRepeat(keptOnTakeBack(read.actions, context, text), text);
      let { alreadySaved } = read;
      // Still nothing: a text that names saved events (a pasted calendar, 2026-10-27) only repeats them.
      if (read.empty && !read.chitChat && !read.howTo) alreadySaved = namedEvents(context.events, text);
      if (read.howTo) return { actions, howTo: true };
      if (read.chitChat) return { actions, chitChat: true };
      // Keep the raw answer when any of it was dropped, so /reflect can show why.
      const fullyUsed = actions.length + passed.length === proposed && alreadySaved.length === claimed && actions.length + alreadySaved.length + passed.length > 0;
      return {
        actions,
        ...(alreadySaved.length && { alreadySaved }),
        ...(passed.length && { passed }),
        ...(!fullyUsed && { aiResponse: JSON.stringify(result) }),
      };
    },
  };
}

// "Haircut every 6 weeks" is a repeat MyTextMate can't do yet, and the reply says so whether or not the model did: one
// left it out 3 of 3 times, so the haircut looked like it would repeat (2026-12-28). Only when the text adds one thing, so
// the note can't land on another.
const EVERY_FEW = /\bevery\s+(\d+|two|three|four|five|six|seven|eight|nine|ten|twelve|few|couple(\s+of)?)\s+(hours?|days?|weeks?|months?|years?)\b/i;

function sayCantRepeat(actions: Action[], text: string): Action[] {
  const [only] = actions;
  if (actions.length !== 1 || only.type !== "createEvent" || only.repeat || !EVERY_FEW.test(text)) return actions;
  return [{ ...only, unsupportedRepeat: true }];
}

// "Just ..." right after a reply that added one thing several times, and something else, takes back only that thing's
// other copies. The model also deleted the something else 2 of 5 times (#748), so when it deletes copies of what the
// text names, it can delete only those.
function keptOnTakeBack(actions: Action[], { previous, events }: InterpreterContext, text: string): Action[] {
  if (!previous || !/\b(just|only)\b/i.test(text)) return actions;
  const words = new Set(text.toLowerCase().split(/\W+/));
  const titleOf = (action: Action) => (action.type === "deleteEvent" && action.eventId ? events.find((event) => event.id === action.eventId)?.title.toLowerCase() : undefined);
  const named = new Set(actions.map(titleOf).filter((title): title is string => !!title && title.split(/\W+/).filter(Boolean).every((word) => words.has(word))));
  if (!named.size) return actions;
  return actions.filter((action) => {
    const title = titleOf(action);
    return title === undefined || named.has(title);
  });
}

// A done with only a to-do word, either way round: "to do list done", "completed to do", "done with my tasks" (#601).
const TODO_WORD = String.raw`(my |the )?(to[\s-]?dos?|tasks?)( list)?`;
const DONE_WORD = String.raw`(done|finished|completed?|checked off)`;
const TODO_DONE = new RegExp(String.raw`^(${DONE_WORD}\s+(with\s+)?${TODO_WORD}|${TODO_WORD}\s+((is|are)\s+)?${DONE_WORD})[.!]*$`, "i");

// An email sent to the number starts with its subject, encoded ("=?UTF-8?B?...?="), which the model decoded and read as
// a question (reflect 2026-12-16, #737): the line is dropped.
function withoutMailSubject(text: string): string {
  return text.replace(/^\s*=\?[^?\s]+\?[bq]\?[^?\s]*\?=[ \t]*\n?/i, "");
}

// Words that say a text is about a day or time.
const DATED = /\d|\b(today|tonight|tomorrow|tmrw|tmr|mon|tues?|wed|thu|thurs|fri|sat|sun)/i;

// One model answer as actions, plus how many it proposed (to tell whether any were dropped).
function readResult(result: WorkersAiResult, context: InterpreterContext, text: string) {
  const response = readResponse(result);
  const proposedActions = (response?.actions ?? []).map((item) => withListDate(item, text, context.localNow));
  const read = byLeadingDates(
    inWeekOrder(proposedActions.map((item) => [item, toAction(item, context, text)] as const), text),
    text,
    context.localNow,
  ).filter((action) => action !== null);
  // A month and day that passed in the last 2 months is left off, not saved a year ahead (reflect 2026-11-15).
  const passed = [...new Set(read.flatMap((action) => ("passed" in action ? [action.passed] : [])))];
  const valid = withPlace(neverAddOnDelete(read.filter((action): action is Action => !("passed" in action)), text), text);
  // Models sometimes repeat an action word for word; keep the first copy.
  const kept = remindIfAsked(
    valid.filter((action, index) => valid.findIndex((other) => JSON.stringify(other) === JSON.stringify(action)) === index),
    text,
  );
  const remindTonight = nightBeforeAt(tonightAt(kept, text, context), text, context);
  // "ok i booked the hotel" finishes a saved "Book hotel in Tampa", whatever the model made of it (reflect 2026-11-17).
  const finished = pastTenseDone(context.events, text);
  const actions = finished.length ? withDone(remindTonight, finished) : remindTonight;
  // Events the text only repeats, by ID. A label that matches no event is dropped, and so is an event that shares no
  // word with the text: the model once called "pay phone bill by the 1st" an already-saved "Essay" (2026-10-27).
  const claimed = Array.isArray(response?.alreadySaved) ? response.alreadySaved : [];
  const words = new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const saved = claimed
    .map((name) => context.events.find((_, index) => label(index) === name))
    .filter((event) => event && (event.title.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).some((word) => words.has(word)))
    .map((event) => event!.id);
  // A rename to the name it already has changes nothing, so it's already on their list, not "Sorry" (reflect 2026-11-10:
  // "change it to just "cancel sendgrid"" got "Sorry" twice).
  const sameName = proposedActions.flatMap((item) => {
    if (item.action !== "updateEvent" || typeof item.title !== "string" || item.date || item.time || item.done !== undefined || item.remind) return [];
    const event = context.events.find((_, index) => label(index) === item.event);
    return event && event.title.trim().toLowerCase() === item.title.trim().toLowerCase() ? [event.id] : [];
  });
  const alreadySaved = [...new Set([...saved, ...sameName])];
  return {
    actions,
    alreadySaved,
    proposed: proposedActions.length,
    claimed: claimed.length,
    passed,
    chitChat: response?.chitChat === true && !proposedActions.length && !finished.length,
    howTo: response?.howTo === true && !proposedActions.length && !finished.length,
    empty: !actions.length && !alreadySaved.length && !passed.length,
  };
}

// Saved events whose every title word is in the text, by ID, when there are at least 2: one name alone could be a
// failed "delete dentist" as easily as a repeat.
function namedEvents(events: InterpreterContext["events"], text: string): string[] {
  const normalize = (value: string) => value.toLowerCase().replace(/\u2019/g, "'").match(/[a-z0-9']+/g) ?? [];
  const words = new Set(normalize(text));
  const named = events.filter((event) => normalize(event.title).every((word) => words.has(word))).map((event) => event.id);
  return named.length >= 2 ? named : [];
}

// "Remind me" always means a reminder: the model once left it off a monthly repeat (2026-10-27). With one dated event
// in the text, it gets one at its time, or an hour before for an appointment, as the prompt asks of the model.
const REMIND_WORDS = /\b(remind|text me|ping me|alert me|notify me)\b/i;

const APPOINTMENT = /\b(appt|appointment|dentist|doctor|dr|orthodontist|therapy|meeting|class|lecture|interview|lesson|practice|game|flight|haircut|vet|exam|conference)\b/i;

// A reminder for an appointment always comes an hour before, whatever the model said: it once gave "at the time" for
// "Remind me dentist appt 10/28 @ 11" (2026-11-02).
function remindIfAsked(actions: Action[], text: string): Action[] {
  const early = actions.map((action) => (action.type === "createEvent" && action.appointment && action.remind === true ? { ...action, remind: "early" as const } : action));
  const dated = early.filter((action) => action.type === "createEvent" && action.localDateTime);
  if (!REMIND_WORDS.test(text) || dated.length !== 1) return early;
  return early.map((action) =>
    action === dated[0] && action.type === "createEvent" && !action.remind ? { ...action, remind: action.appointment || APPOINTMENT.test(action.title) ? "early" : true } : action,
  );
}

// "Remind me later tonight", with no time, about something due today texts at 8 PM that day, not "It's on your list for
// today" after the morning list went out (Mr. Levine, 2026-11-19). For an all-day item, or one due at 8 PM or later.
const TONIGHT = /\btonight\b/i;
const TONIGHT_HOUR = "20:00";

function tonightAt(actions: Action[], text: string, { events, localNow }: InterpreterContext): Action[] {
  const now = localNow.toISOString();
  const today = now.slice(0, 10);
  if (!TONIGHT.test(text) || !REMIND_WORDS.test(text) || /\d|\b(noon|midnight)\b/i.test(text) || now.slice(11, 16) >= TONIGHT_HOUR) return actions;
  const dueTonight = (localDateTime: string | null | undefined, allDay: boolean | undefined) =>
    !!localDateTime && localDateTime.slice(0, 10) === today && (!!allDay || localDateTime.slice(11, 16) >= TONIGHT_HOUR);
  const at = { at: `${today}T${TONIGHT_HOUR}` };
  return actions.map((action) => {
    if (action.type === "createEvent" && action.remind && !action.repeat && dueTonight(action.localDateTime, action.allDay)) return { ...action, remind: at };
    if (action.type !== "updateEvent" || !action.eventId || !action.remind || "skip" in action) return action;
    const event = events.find((each) => each.id === action.eventId);
    return dueTonight(action.localDateTime ?? event?.localDateTime, action.allDay ?? event?.allDay) ? { ...action, remind: at } : action;
  });
}

// "Remind me the night before" texts at 8 PM the evening before the item's day, not at the item's own time (reflect
// 2026-12-12; 8 PM decided by Mr. Levine, 2026-12-17). Not for a repeat, nor once that 8 PM has passed.
const NIGHT_BEFORE = /\b(night|evening) before\b/i;

function nightBeforeAt(actions: Action[], text: string, { events, localNow }: InterpreterContext): Action[] {
  if (!NIGHT_BEFORE.test(text) || !REMIND_WORDS.test(text)) return actions;
  const now = localNow.toISOString().slice(0, 16);
  const at = (localDateTime: string | null | undefined): { at: string } | undefined => {
    if (!localDateTime) return undefined;
    const evening = `${new Date(Date.parse(`${localDateTime.slice(0, 10)}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)}T${TONIGHT_HOUR}`;
    return evening > now ? { at: evening } : undefined;
  };
  return actions.map((action) => {
    if (action.type === "createEvent" && action.remind && !action.repeat) {
      const remind = at(action.localDateTime);
      return remind ? { ...action, remind } : action;
    }
    if (action.type !== "updateEvent" || !action.eventId || !action.remind || "skip" in action) return action;
    const event = events.find((each) => each.id === action.eventId);
    if (event?.repeat) return action;
    const remind = at(action.localDateTime ?? event?.localDateTime);
    return remind ? { ...action, remind } : action;
  });
}

// A past-tense verb that matches a saved to-do's verb means it's done, like "done with ...": "ok i booked bayfront inn"
// was added as a new to-do, "Booked bayfront inn", next to "Book bayfront inn st augustine", and the model called "ok i
// booked the hotel" chit-chat (reflect 2026-11-17). The to-do's verb must be its first word, and one of its other words
// must come after the past tense in the text. Not for a text that says it isn't done ("haven't booked it yet"), nor when
// one past tense fits two to-dos.
const PAST_TENSE: Record<string, string> = {
  paid: "pay", sent: "send", bought: "buy", made: "make", did: "do", wrote: "write", got: "get", took: "take", went: "go",
  gave: "give", told: "tell", found: "find", brought: "bring", left: "leave", met: "meet", sold: "sell", kept: "keep",
  spent: "spend", built: "build", ate: "eat", saw: "see", ran: "run", drove: "drive", picked: "pick", began: "begin",
};
const NOT_DONE = /\b(not|never|yet|still|forgot|need|needs|gotta|should|will|going|dont|didnt|havent|hasnt|cant|wont)\b|n['’]t\b/i;
const TODO_SMALL = new Set(["the", "a", "an", "my", "our", "of", "and", "to", "for", "in", "at", "on", "with", "about", "up", "i"]);

function baseForms(word: string): string[] {
  if (PAST_TENSE[word]) return [PAST_TENSE[word]];
  if (word.length < 5 || !word.endsWith("ed")) return [];
  const stem = word.slice(0, -2); // booked
  return [stem, word.slice(0, -1), stem.replace(/(.)\1$/, "$1"), word.replace(/ied$/, "y")]; // scheduled, submitted, applied
}

function pastTenseDone(events: InterpreterContext["events"], text: string): { id: string; past: string }[] {
  if (NOT_DONE.test(text) || text.includes("?")) return [];
  const words = text.toLowerCase().replace(/’/g, "'").match(/[a-z']+/g) ?? [];
  const found = events.flatMap((event) => {
    const [verb, ...rest] = event.title.toLowerCase().match(/[a-z']+/g) ?? [];
    if (event.localDateTime || event.done || !verb) return [];
    const at = words.findIndex((word) => word !== verb && baseForms(word).includes(verb));
    if (at < 0) return [];
    const after = new Set(words.slice(at + 1));
    return rest.some((word) => !TODO_SMALL.has(word) && after.has(word)) ? [{ id: event.id, past: words[at] }] : [];
  });
  return found.filter(({ past }) => found.filter((other) => other.past === past).length === 1);
}

// Marks each finished to-do done, in place of what the model made of the same words: a new event named with the past
// tense ("Booked bayfront inn"), or a done for something not saved.
function withDone(actions: Action[], finished: { id: string; past: string }[]): Action[] {
  const pasts = finished.map(({ past }) => past);
  const named = (title: string) => pasts.includes(title.toLowerCase().match(/[a-z']+/)?.[0] ?? "");
  const rest = actions.filter(
    (action) =>
      !(action.type === "createEvent" && !action.localDateTime && named(action.title)) &&
      !(action.type === "updateEvent" && action.eventId === null && named(action.title)) &&
      !(action.type === "updateEvent" && finished.some(({ id }) => id === action.eventId) && action.done),
  );
  return [...finished.map(({ id }): Action => ({ type: "updateEvent", eventId: id, done: true })), ...rest];
}

// "Remind me ... at 11:30" about a saved event texts at 11:30, and the event stays put: the time they name wins over an
// hour early or the event's own time (reflect 2026-11-17: "Remind me to do module prep quiz today at 11:30" went out at
// 12:30, an hour before the quiz's 1:30 deadline). Not when the text moves the event, nor at the event's own time ("remind
// me about the dentist at 3pm" for a 3 PM dentist still comes an hour early). Returns "YYYY-MM-DDTHH:mm" local.
const REMIND_AT = /\b(?:remind|text|ping|alert|notify)\s+me\b.*?(?:\bat|@)\s*(\d{1,2})(?::(\d\d))?\s*(a\.?m\.?|p\.?m\.?|a|p)?(?![\d/:])/i;
const MOVE_WORDS = /\b(move[sd]?|moving|now|instead|resched\w*|push(ed)?|change[sd]?|switch(ed)?|postpone\w*)\b/i;

function namedRemindTime(item: ModelAction, event: InterpreterContext["events"][number], localNow: Date, text: string): string | undefined {
  if (item.done || !event.localDateTime || event.allDay || MOVE_WORDS.test(text)) return undefined;
  const match = text.match(REMIND_AT);
  if (!match) return undefined;
  const [, hourWords, minutes = "00", half] = match;
  const hour = Number(hourWords);
  if (hour > 23) return undefined;
  const typed = `${String(hour).padStart(2, "0")}:${minutes}`;
  const time = half ? `${String((hour % 12) + (/^p/i.test(half) ? 12 : 0)).padStart(2, "0")}:${minutes}` : amOrPm(typed, `${event.title} ${item.when ?? ""}`, text);
  if (!time || !TIME.test(time) || time === event.localDateTime.slice(11, 16)) return undefined;
  const day = dateFromWords(item.when, localNow, time, text) ?? event.localDateTime.slice(0, 10);
  return DATE.test(day) ? `${day}T${time}` : undefined;
}

// Models reply in one of two shapes: Workers AI's { response } or OpenAI's { choices: [{ message: { content } }] }.
// The JSON may arrive already parsed or as a string.
type WorkersAiResult = { id?: string; response?: unknown; choices?: { message?: { content?: unknown } }[] };

type ModelResponse = { actions?: ModelAction[]; chitChat?: boolean; howTo?: boolean; alreadySaved?: string[] };

function readResponse(result: WorkersAiResult): ModelResponse | undefined {
  const raw = result.response ?? result.choices?.[0]?.message?.content;
  if (typeof raw !== "string") return raw as ModelResponse | undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

interface ModelAction {
  action?: string;
  title?: string;
  date?: string;
  when?: string;
  time?: string;
  event?: string;
  done?: boolean;
  skip?: boolean; // updateEvent: one time of a repeat is off
  remind?: boolean | string;
  appointment?: boolean;
  repeat?: string;
  days?: string[] | number | string; // weekdays for a weekly repeat; a range for readEvents
  dayOfMonth?: number;
  body?: string;
  feature?: boolean; // createFeedback: asking for something none of the actions can do yet
  hidden?: boolean; // readEvents: what they've hidden
  from?: string; // readEvents: the first day of a stretch they asked about
  to?: string; // readEvents: its last day
  events?: string[]; // readEvents: the labels of every event a question by name could mean
  settings?: {
    sendTime?: string;
    timeZone?: string;
    lookAheadDays?: number;
    skipDays?: string[];
    greeting?: string;
    name?: string;
    maxItems?: number | string;
    showClass?: boolean;
    hide?: string[];
    show?: string[];
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_READ_DAYS = 366;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// The date, time and all-day flag of a "Deleted: ..." reply, when the next text asks to undo it and the model left the
// date off an event with that title. A date the person texts themselves wins (that action already has one).
const UNDO = /\b(?:put|bring|add|get)\s+(?:it|that|this|them)\s+back\b|\bundo\b/i;

function restoredFromDelete(
  previous: InterpreterContext["previous"],
  text: string,
  title: string,
  localNow: Date,
): { localDateTime?: string; allDay?: true } | undefined {
  if (!previous?.reply.startsWith("Deleted: ") || !UNDO.test(text)) return undefined;
  const rest = previous.reply.slice("Deleted: ".length).trim();
  if (rest.startsWith("To do: ")) return rest.slice("To do: ".length).trim().toLowerCase() === title.toLowerCase() ? {} : undefined;
  const match = rest.match(/^[A-Z][a-z]{2}, ([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?(?:, (\d{1,2}):(\d{2}) (AM|PM))?: (.+)$/);
  if (!match) return undefined;
  const [, monthName, dayWords, yearWords, hourWords, minutes, half, name] = match;
  if (name.trim().toLowerCase() !== title.toLowerCase()) return undefined;
  const month = MONTHS.indexOf(monthName.toLowerCase()) + 1;
  const day = Number(dayWords);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const year = yearWords ? Number(yearWords) : localNow.getUTCFullYear();
  const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (new Date(`${date}T00:00:00Z`).getUTCDate() !== day) return undefined;
  if (!hourWords) return { localDateTime: `${date}T23:59`, allDay: true };
  const hour = (Number(hourWords) % 12) + (half === "PM" ? 12 : 0);
  return { localDateTime: `${date}T${String(hour).padStart(2, "0")}:${minutes}` };
}

// Never trust model output: anything malformed is dropped (null). An event whose date passed comes back as { passed }.
function toAction(item: ModelAction, { events, localNow, previous }: InterpreterContext, text: string): Action | { passed: string } | null {
  const title = item.action === "createEvent" ? cleanTitle(withVerb(asTyped(item.title?.trim(), text), text), text) : asTyped(item.title?.trim(), text);
  const event = events.find((_, index) => label(index) === item.event);
  const itemTime = endOfDay(amOrPm(item.time, `${title ?? event?.title ?? ""} ${item.when ?? ""}`, text, event?.localDateTime?.slice(11, 16)), text);

  switch (item.action) {
    case "createEvent": {
      if (!title) return null;
      // A weekly or monthly repeat starts at its first time still ahead, worked out here: models are unreliable at date math.
      // A malformed rule falls through to a one-time event or to-do.
      // A weekly or monthly repeat only when the text says so: the model once made "pay phone bill by the 1st" monthly.
      // Every other week since 2026-10-29. One with no time is all day, like a one-time event (decided 2026-10-29).
      if (item.repeat === "weekly" || item.repeat === "biweekly" || item.repeat === "monthly") {
        const timed = !!itemTime && givesTime(itemTime, text);
        const time = timed ? itemTime : "23:59";
        const days = [...new Set((Array.isArray(item.days) ? item.days : []).map((day) => DAY_NAMES.indexOf(day)).filter((day) => day >= 0))].sort();
        const dayOfMonth = Number(item.dayOfMonth);
        const repeat: Repeat | null =
          item.repeat !== "monthly"
            ? days.length ? `${item.repeat}:${days.join(",")}` : null
            : Number.isInteger(dayOfMonth) && dayOfMonth >= 1 && dayOfMonth <= 31 ? `monthly:${dayOfMonth}` : null;
        if (repeat && TIME.test(time)) {
          const first = firstLocal(repeat, localNow, time);
          const allDay = !timed && { allDay: true as const };
          const appointment = timed && appointmentOf(item, title);
          if (!REPEAT_WORDS.test(text)) return { type: "createEvent", title, localDateTime: first, ...allDay, ...appointment, ...remindOf(item.remind) };
          return { type: "createEvent", title, localDateTime: first, repeat, ...allDay, ...appointment, ...remindOf(item.remind) };
        }
      }
      // A time with no date is set for the next time that hour comes. Models sometimes add "09:00" to a to-do,
      // so a time counts only if the text has a digit in it.
      // The text gives this time, or a follow-up redoes an event whose time the last reply gave ("actually put it back").
      const saysTime =
        !!itemTime && (givesTime(itemTime, text) || (!!previous && previous.reply.toLowerCase().includes(title.toLowerCase()) && givesTime(itemTime, previous.reply)));
      const fromWords = dateFromWords(item.when, localNow, saysTime ? (itemTime ?? "09:00") : "23:59", text);
      // The text must give the time itself: "(844) 625-5299" was read as 8:44 AM (reflect 2026-11-19).
      const timeOnly = !item.date && !fromWords && itemTime && TIME.test(itemTime) && givesTime(itemTime, text);
      const date = fromWords ?? (timeOnly ? nextDateAt(localNow, itemTime!) : item.date);
      if (!date) {
        // "Actually put it back" right after a delete restores the date the delete reply carried, unless the text gives its own.
        const restored = restoredFromDelete(previous, text, title, localNow);
        if (!restored?.localDateTime) return { type: "createEvent", title }; // no date or time: a to-do, so nothing to remind at
        return { type: "createEvent", title, ...restored, ...(!restored.allDay && appointmentOf(item, title)) };
      }
      // A date with no time is all day, kept until the day ends (decided 2026-10-27). Models add a time anyway, so the
      // text decides, event by event ("Dentist thu 3pm, bio quiz mon"). A habit always has a time.
      const habit = (item.repeat === "daily" || isHabit(title, text)) && /\d/.test(text) && !!itemTime;
      const allDay = !timeOnly && !saysTime && !habit;
      const time = allDay ? "23:59" : (itemTime ?? "09:00");
      if (!DATE.test(date) || !TIME.test(time)) return null;
      const passed = passedOn(date, text, localNow) ?? passedWeekdayDay(item, text, localNow);
      if (passed) return { passed };
      const dated = weekAheadIfPassed(date, time, localNow, text);
      // A habit always gets its daily reminder text, and only exists with a time the user gave.
      // Its first time is the next time that hour comes, whatever date the model gave ("Night vitamins 9:15", 2026-10-27).
      if (habit) return { type: "createEvent", title, localDateTime: `${nextDateAt(localNow, time)}T${time}`, remind: true, repeat: "daily" };
      return {
        type: "createEvent",
        title,
        localDateTime: `${dated}T${time}`,
        ...(allDay && { allDay: true as const }),
        ...(!allDay && appointmentOf(item, title)),
        ...remindOf(item.remind),
        // A repeat we can't do yet ("every other tuesday") is added once, and the reply says so.
        ...(item.repeat === "other" && REPEAT_WORDS.test(text) && { unsupportedRepeat: true }),
      };
    }
    case "readEvents": {
      if (item.hidden === true) return { type: "readEvents", hidden: true };
      // A question about one day shows only that day: a 7-day list once ended the day before the one asked about (2026-10-29).
      const day = oneDay(item, localNow, text);
      if (day) return { type: "readEvents", date: day };
      const asked = askedItems(item, events, text);
      if (asked) return { type: "readEvents", ...asked };
      // A named month or a stretch between two dates shows only those days (#531). The text must name a month or a
      // joining word, so a made-up span can't come from "whats coming up".
      const span = spanOf(item, localNow, text);
      if (span) return { type: "readEvents", ...span };
      // The model once read "only show unfinished stuff" and even "whats coming up" as everything (2026-10-27), so a
      // range counts only when the text says one.
      const days = Number(item.days);
      const ranged = /\d|week|month|year|days/i.test(text) && Number.isInteger(days) && days >= 1 && days <= MAX_READ_DAYS;
      if (ranged) return { type: "readEvents", days };
      // "all" or "everything" with no range means everything, whatever the model said ("show me all my stuff" got 7 days).
      const all = /\b(all|every|everything)\b/i.test(text) && !/\d|week|month|year|days|today|tonight|tomorrow/i.test(text);
      return all ? { type: "readEvents", days: "all" } : { type: "readEvents" };
    }
    case "updateEvent": {
      // Done with something no longer saved: only the win is left.
      if (!event) {
        // The model sometimes names a saved item instead of giving its label ("completed to do" -> "Book hotel in
        // Tampa", #598): the one saved item by that exact name is the one done, so it doesn't stay on the list.
        const named = item.done === true && title ? events.filter((each) => each.title.toLowerCase() === title.toLowerCase()) : [];
        if (named.length === 1) return { type: "updateEvent", eventId: named[0].id, done: true };
        return item.done === true && title && !item.event ? { type: "updateEvent", eventId: null, title, done: true } : null;
      }
      // One time of a repeat is off: only a day it falls on, still ahead (Mr. Levine, 2026-11-23).
      if (item.skip === true) {
        const day = dateFromWords(item.when, localNow, event.localDateTime?.slice(11, 16) ?? "23:59", text) ?? item.date;
        const ok = event.repeat && event.localDateTime && day && DATE.test(day) && day >= localNow.toISOString().slice(0, 10);
        return ok && fallsOnDay(event.repeat!, day, event.localDateTime!.slice(0, 10)) ? { type: "updateEvent", eventId: event.id, skip: day } : null;
      }
      const remindAt = namedRemindTime(item, event, localNow, text);
      if (remindAt) return { type: "updateEvent", eventId: event.id, remind: { at: remindAt } };
      // A to-do has no date or time yet, so it can only get one if the text gives a date.
      const [oldDate, oldTime] = event.localDateTime?.split("T") ?? [undefined, undefined];
      // An all-day event, or a to-do getting a date, stays all day until the text gives a time (decided 2026-10-27).
      const timed = !!itemTime && (givesTime(itemTime, text) || (!item.date && !item.when && /\d/.test(text)));
      const allDay = !timed && (!!event.allDay || !event.localDateTime);
      const time = allDay ? "23:59" : (itemTime ?? oldTime ?? "09:00");
      if (!TIME.test(time)) return null;
      const newDate = dateFromWords(item.when, localNow, time, text) ?? item.date;
      if (newDate && !DATE.test(newDate)) return null;
      const date = newDate ? weekAheadIfPassed(newDate, time, localNow, text) : oldDate;
      const localDateTime = date ? `${date}T${time}` : null;
      // Keep only real changes, so "set done to what it already is" doesn't count as an update.
      const changes = {
        ...(title && title !== event.title ? { title } : {}),
        ...(localDateTime && localDateTime !== event.localDateTime ? { localDateTime } : {}),
        ...(localDateTime && allDay !== !!event.allDay ? { allDay } : {}),
        ...(typeof item.done === "boolean" && item.done !== event.done ? { done: item.done } : {}),
        // A to-do has no time to remind at until it gets a date.
        ...(localDateTime || event.localDateTime ? remindOf(item.remind) : {}),
      };
      return Object.keys(changes).length ? { type: "updateEvent", eventId: event.id, ...changes } : null;
    }
    case "deleteEvent": {
      // A day the text names that a repeat falls on removes only that day, never the whole repeat: "remove the Dec 23
      // one" deleted a monthly repeat (reflect 2026-12-12). A repeat named with no day is still removed whole.
      if (event?.repeat && event.localDateTime && item.when && text.toLowerCase().includes(item.when.toLowerCase().trim())) {
        const day = dateFromWords(item.when, localNow, event.localDateTime.slice(11, 16), text) ?? item.date;
        if (day && DATE.test(day) && day >= localNow.toISOString().slice(0, 10) && fallsOnDay(event.repeat, day, event.localDateTime.slice(0, 10))) {
          return { type: "updateEvent", eventId: event.id, skip: day };
        }
      }
      if (event) return { type: "deleteEvent", eventId: event.id };
      // Nothing saved by that name: the reply says so, and lists that day (reflect 2026-11-12).
      const name = title && withoutWhenWords(title.replace(DELETE_TITLE, "").replace(/^(my|the|a)\s+/i, ""));
      if (!name) return null;
      const day = dateFromWords(item.when, localNow, "23:59", text) ?? item.date;
      return { type: "deleteEvent", eventId: null, title: name[0].toUpperCase() + name.slice(1), ...(day && DATE.test(day) && { localDate: day }) };
    }
    case "createFeedback": {
      const body = item.body?.trim();
      return body ? { type: "createFeedback", body, ...(item.feature === true && { feature: true as const }) } : null;
    }
    case "updateUser": {
      const settings = item.settings ?? {};
      const changes: UserChanges = {};
      if (settings.sendTime && TIME.test(settings.sendTime)) changes.sendTime = settings.sendTime;
      if (settings.timeZone && isTimeZone(settings.timeZone)) changes.timeZone = settings.timeZone;
      if (Number.isInteger(settings.lookAheadDays) && settings.lookAheadDays! >= 1 && settings.lookAheadDays! <= 30) {
        changes.lookAheadDays = settings.lookAheadDays;
      }
      if (settings.skipDays) {
        changes.skipDays = [...new Set(settings.skipDays.map((day) => DAY_NAMES.indexOf(day)).filter((day) => day >= 0))].sort();
      }
      const greeting = typeof settings.greeting === "string" ? shortWords(settings.greeting, GREETING_WORDS) : undefined;
      if (greeting) changes.greeting = greeting[0].toUpperCase() + greeting.slice(1);
      // Each part of a name starts with a capital ("mary-jo" is "Mary-Jo"); the rest stays as typed ("McKenzie").
      const name = typeof settings.name === "string" ? shortWords(settings.name) : undefined;
      if (name) changes.name = name.replace(/(^|[\s-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
      // 1 to 20 items a day, or "all" for no cap (decided 2026-10-30).
      if (settings.maxItems === "all") changes.maxItems = 0;
      else if (Number.isInteger(settings.maxItems) && Number(settings.maxItems) >= 1 && Number(settings.maxItems) <= 20) changes.maxItems = Number(settings.maxItems);
      if (typeof settings.showClass === "boolean") changes.showClass = settings.showClass;
      for (const key of ["hide", "show"] as const) {
        const words = Array.isArray(settings[key]) ? settings[key].filter((word) => typeof word === "string" && word.trim()).map((word) => word.trim()) : [];
        if (words.length) changes[key] = words.slice(0, 20);
      }
      return Object.keys(changes).length ? { type: "updateUser", changes } : null;
    }
    default:
      return null;
  }
}

// Something they go to, from the model, or from the words code knows for one (the model leaves it out at times), or
// a reminder the model put an hour early, which it only does for one (tips by moment, 2026-11-02).
function appointmentOf(item: ModelAction, title: string): { appointment: true } | Record<string, never> {
  return item.appointment === true || item.remind === "early" || APPOINTMENT.test(title) ? { appointment: true } : {};
}

// "Midnight" on a day is the end of that day, like a Canvas deadline at 11:59 PM: "3/14 midnight" saved at 12:00 AM
// that morning, already past when texted at 12:10 AM, and was deleted unseen (reflect 2026-11-23).
function endOfDay(time: string | undefined, text: string): string | undefined {
  return time === "00:00" && /\bmidnight\b/i.test(text) ? "23:59" : time;
}

// Before 4 AM, "tomorrow" is the day they wake up: "plan for tomorrow ..." texted at 3:28 AM landed a day late
// (reflect 2026-11-23). They haven't slept yet, so their today is still yesterday.
const LATE_NIGHT_HOURS = 4;

function tomorrowFrom(localNow: Date): string {
  const days = localNow.getUTCHours() < LATE_NIGHT_HOURS ? 0 : 1;
  return new Date(localNow.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

// "remind": true or "early" from the model, as an Action field.
function remindOf(remind: unknown): { remind?: Remind } {
  return remind === "early" ? { remind: "early" } : remind === true ? { remind: true } : {};
}

// Today's date if "HH:mm" is still ahead of the user's local time, otherwise tomorrow's.
function nextDateAt(localNow: Date, time: string): string {
  const ahead = time > localNow.toISOString().slice(11, 16);
  return new Date(localNow.getTime() + (ahead ? 0 : 86_400_000)).toISOString().slice(0, 10);
}

// "orthodontist tues 3pm" texted on a Tuesday at 4 PM: the model picks today, already past, and the event would be
// deleted within a minute (2026-10-27). When the text names today's weekday, a time that has passed means next week.
const DAY_WORDS = [/\bsun(day)?\b/, /\bmon(day)?\b/, /\btues?(day)?\b/, /\bwed(s|nesday)?\b/, /\bthu(rs?)?(day)?\b/, /\bfri(day)?\b/, /\bsat(urday)?\b/];

function weekAheadIfPassed(date: string, time: string, localNow: Date, text: string): string {
  const now = localNow.toISOString();
  if (date !== now.slice(0, 10) || time > now.slice(11, 16) || !DAY_WORDS[localNow.getUTCDay()].test(text.toLowerCase())) return date;
  return new Date(localNow.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
}

// The model copies the user's words for the day ("wed", "tmrw", "the 1st") and the date is worked out here: models
// are unreliable at date math ("dentist moved to wed" once landed on a Thursday, 2026-10-27). Words it can't read
// ("next friday", "10/28") keep the model's date.
function dateFromWords(when: string | undefined, localNow: Date, time: string, text: string): string | undefined {
  const words = when?.toLowerCase().trim();
  if (!words || !text.toLowerCase().includes(words)) return undefined;
  const today = localNow.toISOString().slice(0, 10);
  // A weekday written next to a date ("wed Nov 18", "Nov 18 (wed)", "wed 11/18") means that date: the model copied only
  // "wed", and the next Wednesday was a week early (reflect 2026-11-10).
  const pinned = pinnedDate(text, today);
  if (pinned && pinned.span.includes(words)) return pinned.date;
  if (/^(today|tonight|this (morning|afternoon|evening))$/.test(words)) return today;
  if (/^(tomorrow|tmrw?|tmw)( (morning|afternoon|evening|night))?$/.test(words)) return tomorrowFrom(localNow);
  const bare = words.replace(/^(on|this) /, "");
  // "Next <today's weekday>" is a week from today: "next Monday" texted on a Monday was saved 9 days out (reflect
  // 2026-12-12, #747). Another "next <day>" can mean this week's or next week's, so the model's date stands.
  const nextDay = weekdayIndex(bare.match(/^next (\w+)$/)?.[1]);
  if (nextDay >= 0 && nextDay === localNow.getUTCDay()) return new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const day = weekdayIndex(bare);
  if (day >= 0) return firstLocal(`weekly:${day}`, localNow, time).slice(0, 10);
  const dayOfMonth = Number(bare.match(/^(?:the )?(\d{1,2})(?:st|nd|rd|th)$/)?.[1]);
  if (dayOfMonth >= 1 && dayOfMonth <= 31) return firstLocal(`monthly:${dayOfMonth}`, localNow, time).slice(0, 10);
  // A month and day ("10/28") is the next one, this year or next: the model once put a date that had passed this year,
  // which is deleted within a minute (2026-11-02).
  const [, month, monthDay] = bare.match(/^(\d{1,2})\/(\d{1,2})$/)?.map(Number) ?? [];
  if (month >= 1 && month <= 12 && monthDay >= 1 && monthDay <= 31) {
    const year = localNow.getUTCFullYear();
    const on = (y: number) => `${y}-${String(month).padStart(2, "0")}-${String(monthDay).padStart(2, "0")}`;
    const date = on(year) < today ? on(year + 1) : on(year);
    // A day the month doesn't have ("2/31") is left to the model's date.
    return new Date(Date.UTC(Number(date.slice(0, 4)), month - 1, monthDay)).getUTCDate() === monthDay ? date : undefined;
  }
  return undefined;
}

// A bare weekday's index, 0 for Sunday ("wed", "weds", "thursday", "on fri"), or -1.
function weekdayIndex(words: string | undefined): number {
  const bare = words?.toLowerCase().trim().replace(/^(on|this) /, "") ?? "";
  return bare === "weds" ? 3 : bare.length >= 3 ? DAY_NAMES.findIndex((name) => name.toLowerCase().startsWith(bare)) : -1;
}

// Weekdays listed in week order in one text ("quiz 1 Sunday quiz 2 Monday quiz 3 Tuesday ...") stay in that order: each
// lands on or after the one before, a week later if needed (reflect 2026-11-17: texted on a Tuesday, quizzes 3 to 5
// landed that week, before quiz 1 on Sunday). Only a list of 3 or more, each named by its weekday alone, read in order
// from Sunday or from Monday: two ("dentist thu, quiz mon") could mean either week, so they keep the first of each.
type Read = ReturnType<typeof toAction>;

function inWeekOrder(read: (readonly [ModelAction, Read])[], text: string): Read[] {
  const named = read.flatMap(([item, action]) => {
    const created = action && "type" in action && action.type === "createEvent" && !action.repeat && action.localDateTime ? action : undefined;
    const day = weekdayIndex(item.when);
    const fromWords = !!item.when && text.toLowerCase().includes(item.when.toLowerCase().trim());
    return created && day >= 0 && fromWords && new Date(`${created.localDateTime!.slice(0, 10)}T00:00:00Z`).getUTCDay() === day ? [{ action: created, day }] : [];
  });
  const inOrder = (fromDay: number) => named.every(({ day }, i) => !i || (day - fromDay + 7) % 7 >= (named[i - 1].day - fromDay + 7) % 7);
  if (named.length < 3 || (!inOrder(0) && !inOrder(1))) return read.map(([, action]) => action);
  const moved = new Map<Read, Read>();
  let previous = "";
  for (const { action } of named) {
    let date = action.localDateTime!.slice(0, 10);
    while (previous && date < previous) date = new Date(Date.parse(`${date}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
    previous = date;
    moved.set(action, { ...action, localDateTime: `${date}${action.localDateTime!.slice(10)}` });
  }
  return read.map(([, action]) => moved.get(action) ?? action);
}

// A long text where each date comes before its items ("Monday, March 3 haircut 9 AM vet 3 o'clock March 5 coffee Dana
// noon ...") puts each item on the date written before it, until the next date: the model put 2 of 7 on the date after
// (reflect 2026-11-23). Only when the text starts with a date, names 2 or more, and ends with an item, not a date, so
// "11/24 quiz, essay due 11/30" keeps the essay on the 30th. A date that's passed is left to the rules above.
// In a list with 2 or more dates, an item given only a time takes the last date written before it (reflect 2026-12-16,
// #737: "<date> 3 PM <name> 5 PM" put the second item on today, and its reminder went out today). It's found by a word of
// its title that appears once in the text.
function withListDate(item: ModelAction, text: string, localNow: Date): ModelAction {
  if (item.action !== "createEvent" || item.date || item.when || !item.time || !item.title || item.repeat) return item;
  const mentions = dateMentions(text, localNow);
  if (mentions.length < 2) return item;
  const lower = text.toLowerCase();
  const once = (word: string) => (lower.match(new RegExp(`\\b${word}\\b`, "g")) ?? []).length === 1;
  const word = item.title.toLowerCase().match(/[a-z]{3,}/g)?.find(once);
  if (!word) return item;
  const before = mentions.filter((mention) => mention.end <= lower.search(new RegExp(`\\b${word}\\b`))).at(-1);
  return before ? { ...item, date: before.date } : item;
}

// Each month and day written in a text, with where it is and its date: this year's, or next year's once it passed.
function dateMentions(text: string, localNow: Date) {
  const today = localNow.toISOString().slice(0, 10);
  return [...text.matchAll(new RegExp(`(?:\\b${WEEKDAY}\\b[,.]?\\s+)?${MONTH_DAY}(?![\\d/])`, "gi"))].flatMap((match) => {
    const [, monthName, nameDay, slashMonth, slashDay] = match;
    const month = monthName ? MONTHS.indexOf(monthName.toLowerCase()) + 1 : Number(slashMonth);
    const day = Number(monthName ? nameDay : slashDay);
    if (month < 1 || month > 12 || day < 1 || day > 31) return [];
    const on = (y: number) => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const year = localNow.getUTCFullYear();
    const date = on(year) < today ? on(year + 1) : on(year);
    return [{ at: match.index!, end: match.index! + match[0].length, date }];
  });
}

function byLeadingDates(read: Read[], text: string, localNow: Date): Read[] {
  const today = localNow.toISOString().slice(0, 10);
  const mentions = dateMentions(text, localNow);
  const startsWithDate = mentions[0]?.at === text.length - text.trimStart().length;
  const endsWithItem = /[a-z]{2}/i.test(withoutWhenWords(text.slice(mentions.at(-1)?.end ?? text.length)));
  if (mentions.length < 2 || !startsWithDate || !endsWithItem) return read;
  const lower = text.toLowerCase();
  return read.map((action) => {
    if (!action || !("type" in action) || action.type !== "createEvent" || action.repeat || !action.localDateTime) return action;
    const title = action.title.toLowerCase();
    const firstWord = title.match(/[a-z]{3,}/)?.[0];
    const at = lower.indexOf(title) >= 0 ? lower.indexOf(title) : firstWord ? lower.search(new RegExp(`\\b${firstWord}\\b`)) : -1;
    const before = mentions.filter((mention) => mention.end <= at).at(-1);
    if (at < 0 || !before || before.date < today || before.date === action.localDateTime.slice(0, 10)) return action;
    return { ...action, localDateTime: `${before.date}${action.localDateTime.slice(10)}` };
  });
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAY ="(?:sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday|sday)?";
const MONTH_DAY = "(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?|(\\d{1,2})/(\\d{1,2}))";
const WEEKDAY_THEN_DATE = new RegExp(`\\b${WEEKDAY}\\b[,.]?\\s+${MONTH_DAY}\\b`, "i");
const DATE_THEN_WEEKDAY = new RegExp(`\\b${MONTH_DAY}[,.]?\\s*\\(?${WEEKDAY}\\b`, "i");

// A weekday next to a month and day in the text, and the next such date (this year or next), with the words it spans.
export function pinnedDate(text: string, today: string): { date: string; span: string } | undefined {
  const match = text.match(WEEKDAY_THEN_DATE) ?? text.match(DATE_THEN_WEEKDAY);
  if (!match) return pinnedDayOfMonth(text, today);
  const [span, monthName, nameDay, slashMonth, slashDay] = match;
  const month = monthName ? MONTHS.indexOf(monthName.toLowerCase()) + 1 : Number(slashMonth);
  const day = Number(monthName ? nameDay : slashDay);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const year = Number(today.slice(0, 4));
  const on = (y: number) => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const date = on(year) < today ? on(year + 1) : on(year);
  // A day the month doesn't have ("feb 31") is left to the model's date.
  if (new Date(Date.UTC(Number(date.slice(0, 4)), month - 1, day)).getUTCDate() !== day) return undefined;
  return { date, span: span.toLowerCase() };
}

// A day of the month with its weekday ("the 29th, a Tuesday", "Tuesday the 29th") is the next date where both agree,
// within a year: it was saved as the next Tuesday (reflect 2026-12-12, #747).
const ORDINAL = "(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)";
const ORDINAL_THEN_WEEKDAY = new RegExp(`\\b${ORDINAL}\\b[,\\s(]+(?:(?:on\\s+)?an?\\s+)?(${WEEKDAY})\\b`, "i");
const WEEKDAY_THEN_ORDINAL = new RegExp(`\\b(${WEEKDAY})\\b[,\\s]+${ORDINAL}\\b`, "i");

function pinnedDayOfMonth(text: string, today: string): { date: string; span: string } | undefined {
  const first = text.match(ORDINAL_THEN_WEEKDAY);
  const second = first ? undefined : text.match(WEEKDAY_THEN_ORDINAL);
  const match = first ?? second;
  if (!match) return undefined;
  const dayOfMonth = Number(first ? first[1] : second![2]);
  const weekday = weekdayIndex(first ? first[2] : second![1]);
  if (dayOfMonth < 1 || dayOfMonth > 31 || weekday < 0) return undefined;
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  for (let i = 0; i < 12; i++) {
    const date = new Date(Date.UTC(year, month - 1 + i, dayOfMonth));
    const day = date.toISOString().slice(0, 10);
    if (date.getUTCDate() === dayOfMonth && day >= today && date.getUTCDay() === weekday) return { date: day, span: match[0].toLowerCase() };
  }
  return undefined;
}

// The one day a question asks about, as "YYYY-MM-DD". Its words must be in the text and name a day ("fri", "nov 4",
// "11/4", "tomorrow"), not a range ("this week", "next 3 days"), and the day can't have passed.
const ONE_DAY = /\d|\b(today|tonight|tomorrow|tmrw?|tmw|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;
const RANGE = /\b(weeks?|weekend|months?|years?|days)\b/i;

function oneDay(item: ModelAction, localNow: Date, text: string): string | undefined {
  const when = item.when?.trim();
  if (!when || !ONE_DAY.test(when) || RANGE.test(when) || !text.toLowerCase().includes(when.toLowerCase())) return undefined;
  const date = dateFromWords(when, localNow, "23:59", text) ?? item.date;
  return date && DATE.test(date) && date >= localNow.toISOString().slice(0, 10) ? date : undefined;
}

// A question about saved items by name ("when is my dentist appointment"), #524: the user's words for it, as typed,
// and the IDs of every known event it could be. The words must be in the text and name something, not the whole list
// ("show me everything"), so a made-up lookup can't replace "what's coming up". Labels the model made up are dropped.
const WHOLE_LIST = /^(my )?(everything|all|anything|stuff|things|events?|list|schedule|calendar|plans?)( coming up)?$/i;

function askedItems(item: ModelAction, events: InterpreterContext["events"], text: string): { title: string; eventIds: string[] } | undefined {
  const words = item.title?.trim();
  if (!words || !Array.isArray(item.events) || WHOLE_LIST.test(words)) return undefined;
  const at = text.toLowerCase().indexOf(words.toLowerCase());
  if (at < 0) return undefined;
  const ids = item.events.map((name) => events.find((_, index) => label(index) === name)?.id).filter((id): id is string => !!id);
  return { title: text.slice(at, at + words.length), eventIds: [...new Set(ids)] };
}

// The stretch a question asks about, "YYYY-MM-DD" both ends included, for "what's in January" or "anything between now
// and March". Both dates must be real, the text must name a month, say "month" ("next month") or say "between",
// "until", "through", "from" or "to", the end can't come before the start or before today, and a start in the past begins today. At most a year.
const MONTH = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/i;
const JOINER = /\b(between|until|till|through|thru|from|to|months?)\b/i;

function spanOf(item: ModelAction, localNow: Date, text: string): { from: string; through: string } | undefined {
  const { from, to } = item;
  if (!from || !to || !DATE.test(from) || !DATE.test(to) || !(MONTH.test(text) || JOINER.test(text))) return undefined;
  const today = localNow.toISOString().slice(0, 10);
  const real = (date: string) => new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
  if (!real(from) || !real(to) || to < from || to < today) return undefined;
  // "Now" starts a stretch today, even late in the evening, when the model reads it as tomorrow (#759).
  const start = from < today || /\b(?:between|from)\s+now\b/i.test(text) ? today : from;
  const days = (Date.parse(to) - Date.parse(start)) / 86_400_000;
  return days <= MAX_READ_DAYS ? { from: start, through: to } : undefined;
}

// AM or PM, unless the text says which ("5:30am", "7a", "4pm") or gives 24-hour time ("06:00", "16:00"):
// - A night word in the title or day makes 5 to 11 PM ("Night vitamins 9:15" was once 9:15 AM, 2026-10-27).
// - 1 to 6 means PM ("dr appt at 2:15" was once 2:15 AM), unless the text is about the morning (decided 2026-10-27).
// - Moving an event to 1 to 6 picks whichever is closer to its old time ("6:00 not 9:00" is 6 AM, decided 2026-10-27).
function amOrPm(time: string | undefined, words: string, text: string, oldTime?: string): string | undefined {
  if (!time || !TIME.test(time) || /\d\s*(a\.?m\.?|a|p\.?m\.?|p)\b/i.test(text) || /\b(0\d|1[3-9]|2[0-3]):\d\d/.test(text)) return time;
  const hour = Number(time.slice(0, 2));
  const minutes = time.slice(2);
  const twelve = hour % 12;
  if (oldTime && twelve >= 1 && twelve <= 6) {
    const minutesOf = (h: number) => h * 60 + Number(minutes.slice(1));
    const old = Number(oldTime.slice(0, 2)) * 60 + Number(oldTime.slice(3));
    const am = Math.abs(minutesOf(twelve) - old) < Math.abs(minutesOf(twelve + 12) - old);
    return `${String(am ? twelve : twelve + 12).padStart(2, "0")}${minutes}`;
  }
  const night = hour >= 5 && hour <= 11 && /\b(night|tonight|evening)\b/i.test(words);
  const bare = hour >= 1 && hour <= 6 && !/\b(morning|wake|breakfast|sunrise|early)\b/i.test(text);
  return night || bare ? `${hour + 12}${minutes}` : time;
}

// Whether the text gives this "HH:mm": its hour as a number on its own ("3pm", "@ 11", "by 5", "2:15", not the "9" of
// "Oct 29" or "11/9"), or a time-of-day word the model turned into a time ("noon", "tonight", "dinner").
const TIME_OF_DAY = /\b(noon|midnight|morning|afternoon|evening|tonight|night|breakfast|lunch|dinner)\b/i;

function givesTime(time: string, text: string): boolean {
  const hour = Number(time.slice(0, 2));
  const hours = [...new Set([hour % 12 || 12, hour])].join("|");
  return TIME_OF_DAY.test(text) || new RegExp(`(^|[^\\d/])0?(${hours})(?![\\d/])`).test(text);
}

// Obvious habits repeat daily without being told (see CLAUDE.md), but the model sometimes misses one ("Night vitamins
// 9:15", 1 of 3 runs, 2026-10-27): meds, vitamins or pills with a time and no day are a habit. "Pick up meds 3pm" isn't.
const HABIT_WORDS = /\b(meds|medication|medicine|vitamins?|pills?|supplements?|inhaler|insulin)\b/i;
const NOT_HABIT = /\b(pick|refill|buy|order|get|call|renew|schedule)\b/i;
const DAY_WORDS_ANY = /\d+\/\d+|\b(today|tonight|tomorrow|tmrw|tmr|mon|tues?|wed|thu|thurs|fri|sat|sun)[a-z]*\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d/i;

function isHabit(title: string, text: string): boolean {
  return HABIT_WORDS.test(title) && !NOT_HABIT.test(title) && !DAY_WORDS_ANY.test(text);
}

// Words that ask for a repeat ("every", "each", "daily", "mondays").
const REPEAT_WORDS = /\b(every|each|daily|weekly|monthly|biweekly|(sun|mon|tues?|wed|wednes|thurs?|fri|satur|sat)(day)?s)\b/i;

// Models drop a leading verb ("Urgent: Make Eye Doctor Appt" became "Eye Doctor Appt", 2 of 3 runs, 2026-10-27).
// A title found in the text gets back the one word right before it, as typed, unless that word is filler.
const FILLER = new Set(["add", "put", "set", "new", "remind", "me", "to", "please", "pls", "i", "need", "have", "got", "gotta",
  "must", "should", "the", "a", "an", "my", "todo", "reminder", "note", "and", "also", "then", "plus", "with", "for", "about",
  "at", "on", "of", "in", "by", "from", "is", "it", "this", "that", "there", "just", "so", "oh", "hey", "hi", "ok", "okay"]);
// Nor a day, time or repeat word: "every other thurs car washed" is "Car washed", not "Thurs car washed" (2026-11-01),
// and "fri 8:05 am faculty meeting" is "Faculty meeting", not "Am Faculty meeting" (reflect 2026-11-06, second). A holiday
// is a day too: "after Xmas put $800 on credit" was "Xmas Put $800 on credit" (reflect 2026-11-10).
const WHEN_WORD = /^(today|tonight|tomorrow|tmrw?|tmw|morning|afternoon|evening|night|am|pm|noon|midnight|every|other|next|daily|weekly|monthly|biweekly|xmas|christmas|thanksgiving|easter|halloween|hanukkah|holidays?|years?|break|(sun|mon|tue|tues|wed|weds|wednes|thu|thur|thurs|fri|sat|satur)(day)?s?)$/i;

function withVerb(title: string | undefined, text: string): string | undefined {
  if (!title) return title;
  const index = text.toLowerCase().indexOf(title.toLowerCase());
  const before = index > 0 ? text.slice(0, index).match(/(?:^|[\s:,.;-])([A-Za-z]+)\s+$/)?.[1] : undefined;
  if (!before || FILLER.has(before.toLowerCase()) || WHEN_WORD.test(before)) return title;
  const typed = text.slice(text.lastIndexOf(before, index), index) + title;
  return typed[0].toUpperCase() + typed.slice(1);
}

// What a date or time starts with ("friday", "tmrw", "nov 20", "3pm", "the 1st").
const WHEN_SOURCE = "(?:the\\s+)?(?:next\\s+|this\\s+)?(?:today|tonight|tomorrow|tmrw?|tmw|morning|afternoon|evening|night|noon|midnight|(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|\\d)";
// A small word left at a title's end once the date or time after it came out ("Outfit for", from "outfit for friday").
const DANGLING = /\s+(for|on|by|at|due|until|til|before|after|this|next|from|of|to)$/i;
const MOVE_WORD = "(?:move|moved|moving|reschedule|rescheduled|push|pushed|change|changed|switch)";
const MOVED_TITLE = new RegExp(`^${MOVE_WORD}\\s+(?!to\\b)`, "i");
const MOVE_TO = new RegExp(`\\b${MOVE_WORD}\\b.*\\b(?:to|til|until)\\s+${WHEN_SOURCE}`, "i");

// A new event's title, cleaned of what only the date or time explains (reflect 2026-11-12):
// - Moving something that isn't saved adds it under its own name: "Nail appt", not "Move Nail appt".
// - A "cancel" title loses its day and time words: "Cancel lara", not "Cancel tuesday lara".
// - A date word comes out with its small word: "Outfit", not "Outfit for".
function cleanTitle(title: string | undefined, text: string): string | undefined {
  if (!title) return title;
  // A title is one line: the model joined two lines of a pasted list ("Week\n\nCall cousin Ellen", reflect 2026-12-16,
  // #737), and the item is the last one.
  let cleaned = title.split("\n").map((line) => line.trim()).filter(Boolean).at(-1) ?? title;
  if (MOVED_TITLE.test(cleaned) && MOVE_TO.test(text)) cleaned = cleaned.replace(MOVED_TITLE, "");
  if (/^cancel\b/i.test(cleaned)) cleaned = withoutWhenWords(cleaned) || cleaned;
  for (let dangling = cleaned.match(DANGLING); dangling; dangling = cleaned.match(DANGLING)) {
    if (!new RegExp(`\\b${dangling[1]}\\s+${WHEN_SOURCE}`, "i").test(text)) break;
    cleaned = cleaned.slice(0, dangling.index);
  }
  cleaned = cleaned.trim();
  return cleaned ? cleaned[0].toUpperCase() + cleaned.slice(1) : title;
}

// A title without its day and time words: "Cancel tuesday lara 3pm" is "Cancel lara". A part of the day goes only after
// one ("tues night"), so "Cancel game night" stays, and a number only as a time ("3pm", "4:30") or after a month.
const DAY_TOKEN = /^(today|tonight|tomorrow|tmrw?|tmw|(sun|mon|tue|tues|wed|weds|wednes|thu|thur|thurs|fri|sat|satur)(day)?s?|\d{1,2}:\d\d\s*(am|pm|a|p)?|\d{1,2}\s*(am|pm|a|p)|\d{1,2}\/\d{1,2}(\/\d{2,4})?|am|pm|noon|midnight)$/i;
const PART_OF_DAY = /^(morning|afternoon|evening|night)$/i;
const MONTH_TOKEN = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?$/i;
const MONTH_DAY_TOKEN = /^\d{1,2}(st|nd|rd|th)?$/i;

function withoutWhenWords(title: string): string {
  const words = title.split(/\s+/);
  const kept: string[] = [];
  let removing = false;
  for (let i = 0; i < words.length; i++) {
    const bare = words[i].replace(/[,.!?;:]+$/, "");
    const month = MONTH_TOKEN.test(bare) && MONTH_DAY_TOKEN.test((words[i + 1] ?? "").replace(/[,.]+$/, ""));
    const when: boolean = DAY_TOKEN.test(bare) || month || (removing && (PART_OF_DAY.test(bare) || MONTH_DAY_TOKEN.test(bare)));
    if (when) {
      // "on", "this" or "next" before a day word goes with it.
      while (kept.length && /^(on|at|this|next|by)$/i.test(kept.at(-1)!)) kept.pop();
    } else kept.push(words[i]);
    removing = when;
  }
  let rest = kept.join(" ");
  while (DANGLING.test(rest)) rest = rest.replace(DANGLING, "");
  return rest.trim();
}

// "Delete" or "remove" never adds anything (reflect 2026-11-12: "delete tuesday lara" added an event). A text that
// asks to delete or remove, and to add nothing, can't create an event; nor can a title that starts "Delete". Whatever
// the model created is what they meant to delete, so it's looked for, and the reply lists that day instead.
// "Take off" too, which voice typing writes "takeoff by" for "take off my" (#602: it added a second to-do).
const DELETE_ASK = /^\W*(please\s+|pls\s+|plz\s+|can you\s+|could you\s+)?(delete|remove|rm|del|erase|take\s?off)\b/i;
// The verb a model puts in front of what's to delete ("Cancel haircut" for "remove the haircut on friday").
const DELETE_TITLE = /^(cancel|delete|remove|rm|del|erase|take\s?off(\s+by\b)?)\b\s*/i;
const ADD_ASK = /\b(add|new|create|put|also)\b/i;

function neverAddOnDelete(actions: Action[], text: string): Action[] {
  const deleting = DELETE_ASK.test(text) && !ADD_ASK.test(text);
  return actions.flatMap((action): Action[] => {
    if (action.type !== "createEvent" || !(deleting || /^(delete|del|rm)\b/i.test(action.title))) return [action];
    const name = withoutWhenWords(action.title.replace(DELETE_TITLE, "").replace(/^(my|the|a)\s+/i, ""));
    if (!name) return [];
    const title = name[0].toUpperCase() + name.slice(1);
    return [{ type: "deleteEvent", eventId: null, title, ...(action.localDateTime && { localDate: action.localDateTime.slice(0, 10) }) }];
  });
}

// A place or address stays in the title (reflect 2026-11-12 and 2026-11-15: "meet Robin 12:30 at Library" lost
// "Library" twice, even when asked to add it). With one new event in the text, an "at ..." or "@ ..." that names a place
// the title left out goes on its end, as typed: "Meet Robin at Library", "Dentist at 120 Oak St". Not a time ("at 3pm",
// "at noon"), and it stops at the date or time after it.
const PLACE = /(?:\bat|@)\s+([^,;\n]+)/gi;
const NOT_PLACE_WORD = /^(on|by|for|to|and|from|with|until|til|before|after|this|next|every|each)$/i;
const SMALL_WORDS = new Set(["the", "a", "an", "my", "our", "of", "and"]);

// "At a different time" is a schedule notice's time, not a place (#755).
const NOT_A_PLACE = /^(?:a |an |the )?(?:different|new|later|earlier|another|same)\s+time\b/i;

function placeIn(text: string): string | undefined {
  for (const match of text.matchAll(PLACE)) {
    if (NOT_A_PLACE.test(match[1].trim())) continue;
    const words: string[] = [];
    for (const word of match[1].trim().split(/\s+/)) {
      const bare = word.replace(/[.!?:]+$/, "");
      if (DAY_TOKEN.test(bare) || /^\d{1,2}$/.test(bare) || NOT_PLACE_WORD.test(bare) || MONTH_TOKEN.test(bare) || words.length === 6) break;
      words.push(bare);
      if (bare !== word) break; // a sentence ends here
    }
    if (!words.length || TIME_OF_DAY.test(words[0]) || PART_OF_DAY.test(words[0]) || /^(lunch|dinner|breakfast|work|least|last|first|once|all)$/i.test(words[0])) continue;
    if (!/[a-z]/i.test(words.join(" "))) continue;
    return words.join(" ");
  }
  return undefined;
}

function withPlace(actions: Action[], text: string): Action[] {
  const creates = actions.filter((action) => action.type === "createEvent");
  if (creates.length !== 1) return actions;
  const place = placeIn(text);
  if (!place) return actions;
  const titleWords = new Set(creates[0].title.toLowerCase().match(/[a-z0-9']+/g) ?? []);
  const placeWords = (place.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter((word) => !SMALL_WORDS.has(word));
  if (placeWords.some((word) => titleWords.has(word))) return actions;
  return actions.map((action) => (action === creates[0] ? { ...action, title: `${action.title} at ${place}` } : action));
}

// A month and day that passed in the last 2 months, as the text wrote it ("Friday, November 13", "11/13"), is left
// off: it was saved a year ahead, and the reply showed no year (reflect 2026-11-15). Returns that past date, or nothing
// when the text gives a year, or the date is today, ahead, or longer ago (then it's next year's, as before).
const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function passedOn(date: string, text: string, localNow: Date): string | undefined {
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const year = localNow.getUTCFullYear();
  const short = String(year % 100).padStart(2, "0");
  if (/\b(19|20)\d\d\b/.test(text)) return undefined;
  const name = MONTH_NAMES[month - 1];
  const said = new RegExp(
    `\\b${name}[a-z]*\\.?\\s+${day}(st|nd|rd|th)?\\b|\\b${day}(st|nd|rd|th)?\\s+(of\\s+)?${name}|(^|[^\\d/])0?${month}/0?${day}(/${short})?(?![\\d/])`,
    "i",
  ).test(text);
  if (!said) return undefined;
  const today = localNow.toISOString().slice(0, 10);
  const on = (y: number) => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const last = on(year) < today ? on(year) : on(year - 1);
  const twoMonthsAgo = new Date(Date.UTC(year, localNow.getUTCMonth() - 2, localNow.getUTCDate())).toISOString().slice(0, 10);
  return last >= twoMonthsAgo && last < today ? last : undefined;
}

// A weekday with a day of the month and no month ("Wednesday 18th", "wed the 18th") that already passed this month, on
// that weekday, is left off like a past month and day: sent on the 19th it was added anyway (reflect 2026-11-19). Only for
// the event whose day words hold it, or whose date the model put on that day of the month.
const WEEKDAY_DAY = new RegExp(`\\b(${WEEKDAY})\\b[,.]?\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\b`, "i");

function passedWeekdayDay(item: ModelAction, text: string, localNow: Date): string | undefined {
  const match = text.match(WEEKDAY_DAY);
  if (!match) return undefined;
  const [span, weekday, dayWords] = match;
  const day = Number(dayWords);
  const today = localNow.toISOString().slice(0, 10);
  const date = `${today.slice(0, 8)}${String(day).padStart(2, "0")}`;
  const mine = item.when?.toLowerCase().includes(span.toLowerCase()) || Number(item.date?.slice(8, 10)) === day;
  const named = weekdayIndex(weekday) === new Date(`${date}T00:00:00Z`).getUTCDay();
  return mine && named && date < today ? date : undefined;
}

// Titles stay as the user typed them, with only the first letter capitalized.
// Models like to Title Case, so a title found in the text takes the text's own capitalization.
function asTyped(title: string | undefined, text: string): string | undefined {
  if (!title) return title;
  const index = text.toLowerCase().indexOf(title.toLowerCase());
  const typed = index >= 0 ? text.slice(index, index + title.length) : (typedSpan(title, text) ?? title);
  return typed[0].toUpperCase() + typed.slice(1);
}

// Models drop small words ("Call bank" from "call the bank"). If the title's words appear in the text in order,
// with at most two extra words and no numbers between them, the user's own words from first to last are the title.
function typedSpan(title: string, text: string): string | undefined {
  const words = title.toLowerCase().split(/\s+/);
  const lower = text.toLowerCase();
  const find = (word: string, from: number) => {
    const found = lower.slice(from).search(new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`));
    return found < 0 ? -1 : from + found;
  };
  const start = find(words[0], 0);
  if (start < 0) return undefined;
  let end = start;
  for (const word of words) {
    const at = find(word, end);
    if (at < 0) return undefined;
    end = at + word.length;
  }
  const span = text.slice(start, end);
  return span.split(/\s+/).length <= words.length + 2 && !/\d/.test(span) ? span : undefined;
}

function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}
