// The code rules around the AI, checked against answers the model really gave (made-up texts of the same shape), so a
// fix in code is tested without the AI, on any day. The AI itself is tested by tests/ai.
//   npm run test:interpreter

import type { KnownEvent } from "../../src/core/interpreter.ts";
import { workersAiInterpreter } from "../../src/integrations/workers-ai/interpreter.ts";

// Local wall-clock time, as the interpreter reads it (see time.ts): Tuesday, Nov 17, 2026, 11:12 AM.
const TUESDAY = new Date("2026-11-17T11:12:00Z");
const FRIDAY = new Date("2026-11-20T11:12:00Z");

async function interpret(text: string, answer: unknown, events: KnownEvent[] = [], localNow = TUESDAY, previous?: { text: string; reply: string }) {
  const ai = { run: async () => ({ response: answer }) } as unknown as Ai;
  const { aiResponse: _, ...result } = await workersAiInterpreter(ai).interpret(text, { localNow, events, previous });
  return result;
}

const quiz: KnownEvent = { id: "quiz", title: "Module prep quiz", localDateTime: "2026-11-17T13:30", done: false };
const dentist: KnownEvent = { id: "dentist", title: "Dentist", localDateTime: "2026-11-19T15:00", done: false };
const inn: KnownEvent = { id: "inn", title: "Book bayfront inn st augustine", localDateTime: null, done: false };
const stamps: KnownEvent = { id: "stamps", title: "Buy stamps", localDateTime: null, done: false };
const labToday: KnownEvent = { id: "lab", title: "Lab writeup", localDateTime: "2026-11-17T23:59", done: false, allDay: true };
const gameNight: KnownEvent = { id: "game", title: "Game night", localDateTime: "2026-11-19T14:00", done: false, repeat: "weekly:4" };
const day = (when: string, date: string, n: number) => ({ action: "createEvent", title: `Redo lab ${n}`, date, when });

const DEEPSEEK = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
const BACKUP = "@cf/openai/gpt-oss-120b";

async function askModels(deepseek: () => Promise<unknown>, backup: () => Promise<unknown>, timeoutMs = 10) {
  const asked: string[] = [];
  const waits: number[] = [];
  const inputs: Record<string, unknown>[] = [];
  const ai = {
    run: async (model: string, input: Record<string, unknown>) => {
      asked.push(model);
      inputs.push(input);
      return model === DEEPSEEK ? deepseek() : backup();
    },
  } as unknown as Ai;
  const { aiResponse: _, ...result } = await workersAiInterpreter(ai, async (ms) => void waits.push(ms), timeoutMs).interpret("milk", {
    localNow: TUESDAY,
    events: [],
  });
  return { asked, waits, inputs, result };
}

const milk = { response: { actions: [{ action: "createEvent", title: "Milk" }] } };

const cases: { name: string; run: () => Promise<unknown>; expect: unknown }[] = [
  // Reflect 2026-11-17: weekdays listed in week order stay in order.
  {
    name: "a list of weekdays in week order lands in order (Tue, Wed, Thu after Sun, Mon)",
    run: () =>
      interpret("Redo labs over the break so lab 1 Sunday lab 2 Monday lab 3 Tuesday lab 4 Wednesday lab 5 Thursday", {
        actions: [day("Sunday", "2026-11-22", 1), day("Monday", "2026-11-23", 2), day("Tuesday", "2026-11-17", 3), day("Wednesday", "2026-11-18", 4), day("Thursday", "2026-11-19", 5)],
      }),
    expect: { actions: ["2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"].map((date, i) => ({ type: "createEvent", title: `Redo lab ${i + 1}`, localDateTime: `${date}T23:59`, allDay: true })) },
  },
  {
    name: "a week read from Monday keeps Sunday last",
    run: () =>
      interpret("bio quiz wed, chem quiz thu, study group sun", {
        actions: [
          { action: "createEvent", title: "Bio quiz", date: "2026-11-25", when: "wed" },
          { action: "createEvent", title: "Chem quiz", date: "2026-11-26", when: "thu" },
          { action: "createEvent", title: "Study group", date: "2026-11-22", when: "sun" },
        ],
      }, [], FRIDAY),
    expect: { actions: [["Bio quiz", "2026-11-25"], ["Chem quiz", "2026-11-26"], ["Study group", "2026-11-29"]].map(([title, date]) => ({ type: "createEvent", title, localDateTime: `${date}T23:59`, allDay: true })) },
  },
  {
    name: "two weekdays out of week order keep the first of each",
    run: () =>
      interpret("Dentist thu 3pm, bio quiz mon", {
        actions: [
          { action: "createEvent", title: "Dentist", date: "2026-11-26", when: "thu", time: "15:00" },
          { action: "createEvent", title: "Bio quiz", date: "2026-11-23", when: "mon" },
        ],
      }, [], FRIDAY),
    expect: { actions: [{ type: "createEvent", title: "Dentist", localDateTime: "2026-11-26T15:00", appointment: true }, { type: "createEvent", title: "Bio quiz", localDateTime: "2026-11-23T23:59", allDay: true }] },
  },
  // Reflect 2026-11-17: "remind me ... at 11:30" about a saved event texts at 11:30.
  {
    name: "a reminder time they name wins over an hour early",
    run: () => interpret("Remind me to do the module prep quiz today at 11:30", { actions: [{ action: "updateEvent", event: "E1", remind: "early", when: "today" }] }, [quiz]),
    expect: { actions: [{ type: "updateEvent", eventId: "quiz", remind: { at: "2026-11-17T11:30" } }] },
  },
  {
    name: "a reminder time they name never moves the event",
    run: () => interpret("Remind me to do the module prep quiz today at 11:30", { actions: [{ action: "updateEvent", event: "E1", remind: true, time: "11:30" }] }, [quiz]),
    expect: { actions: [{ type: "updateEvent", eventId: "quiz", remind: { at: "2026-11-17T11:30" } }] },
  },
  {
    name: "the event's own time still means an hour early for an appointment",
    run: () => interpret("remind me about the dentist at 3pm", { actions: [{ action: "updateEvent", event: "E1", remind: "early" }] }, [dentist]),
    expect: { actions: [{ type: "updateEvent", eventId: "dentist", remind: "early" }] },
  },
  {
    name: "a moved event still moves",
    run: () => interpret("remind me the dentist moved to 4pm", { actions: [{ action: "updateEvent", event: "E1", time: "16:00", remind: "early" }] }, [dentist]),
    expect: { actions: [{ type: "updateEvent", eventId: "dentist", localDateTime: "2026-11-19T16:00", remind: "early" }] },
  },
  // Reflect 2026-11-17: a past-tense verb matching a saved to-do's marks it done.
  {
    name: "\"ok i booked bayfront inn\" finishes the saved to-do, not a new one",
    run: () => interpret("ok i booked bayfront inn", { actions: [{ action: "createEvent", title: "Booked bayfront inn" }] }, [inn]),
    expect: { actions: [{ type: "updateEvent", eventId: "inn", done: true }] },
  },
  {
    name: "it does even when the model calls it chit-chat",
    run: () => interpret("ok i booked the bayfront inn", { actions: [], chitChat: true }, [inn]),
    expect: { actions: [{ type: "updateEvent", eventId: "inn", done: true }] },
  },
  {
    name: "a done for something not saved, named in the past tense, finishes the saved one",
    run: () => interpret("submitted and booked bayfront inn", { actions: [{ action: "updateEvent", title: "Booked bayfront inn", done: true }] }, [inn]),
    expect: { actions: [{ type: "updateEvent", eventId: "inn", done: true }] },
  },
  {
    name: "not when the text says it isn't done",
    run: () => interpret("haven't booked bayfront inn yet", { actions: [], chitChat: true }, [inn]),
    expect: { actions: [], chitChat: true },
  },
  {
    name: "not for a word the to-do doesn't share",
    run: () => interpret("booked my flight", { actions: [{ action: "createEvent", title: "Booked my flight" }] }, [inn]),
    expect: { actions: [{ type: "createEvent", title: "Booked my flight" }] },
  },
  // HELP's tip 2 suggests "bought stamps" for a "buy stamps" to-do (reflect Nov 19 slice 8): every phrase a tip
  // suggests is a case, whatever the model makes of it.
  {
    name: "HELP's \"bought stamps\" finishes a saved \"Buy stamps\"",
    run: () => interpret("bought stamps", { actions: [{ action: "createEvent", title: "Bought stamps" }] }, [stamps]),
    expect: { actions: [{ type: "updateEvent", eventId: "stamps", done: true }] },
  },
  {
    name: "and when the model calls it chit-chat",
    run: () => interpret("bought stamps", { actions: [], chitChat: true }, [stamps]),
    expect: { actions: [{ type: "updateEvent", eventId: "stamps", done: true }] },
  },
  // Reflect 2026-11-23: midnight is the end of the day, as the model's real answer gave 00:00 of that morning.
  {
    name: "\"11/19 midnight\" is 11:59 PM on the 19th, not 12:00 AM",
    run: () => interpret("11/19 midnight HIS week 12 discussion post", { actions: [{ action: "createEvent", title: "HIS week 12 discussion post", date: "2026-11-19", when: "11/19", time: "00:00" }] }),
    expect: { actions: [{ type: "createEvent", title: "HIS week 12 discussion post", localDateTime: "2026-11-19T23:59" }] },
  },
  {
    name: "a plain 12:00 AM stays 12:00 AM",
    run: () => interpret("flight thu 12am", { actions: [{ action: "createEvent", title: "Flight", date: "2026-11-19", when: "thu", time: "00:00" }] }),
    expect: { actions: [{ type: "createEvent", title: "Flight", localDateTime: "2026-11-19T00:00", appointment: true }] },
  },
  // Reflect 2026-11-23: before 4 AM, "tomorrow" is the day they wake up.
  {
    name: "\"tomorrow\" at 3:28 AM is the same day",
    run: () => interpret("plan for tomorrow finish lab report", { actions: [{ action: "createEvent", title: "Finish lab report", date: "2026-11-18", when: "tomorrow" }] }, [], new Date("2026-11-17T03:28:00Z")),
    expect: { actions: [{ type: "createEvent", title: "Finish lab report", localDateTime: "2026-11-17T23:59", allDay: true }] },
  },
  {
    name: "\"tomorrow\" at 4:30 AM is the next day",
    run: () => interpret("plan for tomorrow finish lab report", { actions: [{ action: "createEvent", title: "Finish lab report", date: "2026-11-18", when: "tomorrow" }] }, [], new Date("2026-11-17T04:30:00Z")),
    expect: { actions: [{ type: "createEvent", title: "Finish lab report", localDateTime: "2026-11-18T23:59", allDay: true }] },
  },
  // Reflect 2026-11-19: "remind me later tonight" about something due today texts at 8 PM.
  {
    name: "\"remind me later tonight\" about an item due today is a reminder at 8 PM",
    run: () => interpret("remind me later tonight to do the lab writeup", { actions: [{ action: "updateEvent", event: "E1", remind: true }] }, [labToday]),
    expect: { actions: [{ type: "updateEvent", eventId: "lab", remind: { at: "2026-11-17T20:00" } }] },
  },
  {
    name: "not once it's past 8 PM",
    run: () => interpret("remind me later tonight to do the lab writeup", { actions: [{ action: "updateEvent", event: "E1", remind: true }] }, [labToday], new Date("2026-11-17T20:30:00Z")),
    expect: { actions: [{ type: "updateEvent", eventId: "lab", remind: true }] },
  },
  // Reflect 2026-12-12: "remind me the night before" texts at 8 PM the evening before.
  {
    name: "\"remind me the night before\" is a reminder at 8 PM the evening before",
    run: () => interpret("remind me the night before about the dentist", { actions: [{ action: "updateEvent", event: "E1", remind: "early" }] }, [dentist]),
    expect: { actions: [{ type: "updateEvent", eventId: "dentist", remind: { at: "2026-11-18T20:00" } }] },
  },
  {
    name: "a new event's night-before reminder is 8 PM the evening before",
    run: () => interpret("remind me the night before: chem exam fri 9am", { actions: [{ action: "createEvent", title: "Chem exam", date: "2026-11-20", when: "fri", time: "09:00", remind: true }] }),
    expect: { actions: [{ type: "createEvent", title: "Chem exam", localDateTime: "2026-11-20T09:00", appointment: true, remind: { at: "2026-11-19T20:00" } }] },
  },
  // Reflect 2026-12-16: a schedule notice is its class at the new time, titled by the class alone.
  {
    name: "\"at a different time\" in a schedule notice is a time, never a place added to the title",
    run: () => interpret("Changed schedule: Bio starts at a different time. 12:00pm tomorrow", { actions: [{ action: "createEvent", title: "Bio", date: "2026-11-18", when: "tomorrow", time: "12:00" }] }),
    expect: { actions: [{ type: "createEvent", title: "Bio", localDateTime: "2026-11-18T12:00" }] },
  },
  // #759: late in the evening the model read "now" as tomorrow.
  {
    name: "\"between now and march\" starts today, even at 9 PM",
    run: () => interpret("anything between now and march", { actions: [{ action: "readEvents", from: "2026-11-18", to: "2027-03-31" }] }, [], new Date("2026-11-17T21:00:00Z")),
    expect: { actions: [{ type: "readEvents", from: "2026-11-17", through: "2027-03-31" }] },
  },
  // Reflect 2026-11-19: a phone number is never a time ("(844) 625-5299" was saved at 8:44 AM).
  {
    name: "a phone number in a to-do is never a time",
    run: () => interpret("call the billing office (844) 625-5299", { actions: [{ action: "createEvent", title: "Call the billing office (844) 625-5299", time: "08:44" }] }),
    expect: { actions: [{ type: "createEvent", title: "Call the billing office (844) 625-5299" }] },
  },
  {
    name: "a time written without a colon beside a phone number still counts",
    run: () => interpret("call the billing office 844-625-5299 at 230", { actions: [{ action: "createEvent", title: "Call the billing office 844-625-5299", time: "14:30" }] }),
    expect: { actions: [{ type: "createEvent", title: "Call the billing office 844-625-5299", localDateTime: "2026-11-17T14:30" }] },
  },
  // Reflect 2026-11-19: "Wednesday 18th" sent on Thursday the 19th was added; it's left off like a past month and day.
  {
    name: "a weekday and day of the month that passed this month is left off",
    run: () => interpret("lab report wednesday 18th", { actions: [{ action: "createEvent", title: "Lab report", date: "2026-12-18", when: "wednesday 18th" }] }, [], new Date("2026-11-19T10:00:00Z")),
    expect: { actions: [], passed: ["2026-11-18"] },
  },
  {
    name: "one still ahead is added",
    run: () => interpret("lab report friday 20th", { actions: [{ action: "createEvent", title: "Lab report", date: "2026-11-20", when: "friday 20th" }] }, [], new Date("2026-11-19T10:00:00Z")),
    expect: { actions: [{ type: "createEvent", title: "Lab report", localDateTime: "2026-11-20T23:59", allDay: true }] },
  },
  // Mr. Levine, 2026-11-23: one time of a repeat off is skipped, not a to-do; only on a day the repeat falls on.
  {
    name: "\"no game night dec 3\" skips that Thursday of a weekly repeat",
    run: () => interpret("no game night dec 3, it's closed", { actions: [{ action: "updateEvent", event: "E1", skip: true, date: "2026-12-03", when: "dec 3" }] }, [gameNight]),
    expect: { actions: [{ type: "updateEvent", eventId: "game", skip: "2026-12-03" }] },
  },
  // Reflect 2026-12-12: "remove the Dec 23 one" deleted a whole repeat.
  {
    name: "\"remove the dec 3 one\" on a repeat removes only that day",
    run: () => interpret("remove the game night dec 3 one", { actions: [{ action: "deleteEvent", event: "E1", date: "2026-12-03", when: "dec 3" }] }, [gameNight]),
    expect: { actions: [{ type: "updateEvent", eventId: "game", skip: "2026-12-03" }] },
  },
  {
    name: "deleting a repeat with no day named still removes the whole repeat",
    run: () => interpret("remove game night", { actions: [{ action: "deleteEvent", event: "E1" }] }, [gameNight]),
    expect: { actions: [{ type: "deleteEvent", eventId: "game" }] },
  },
  {
    name: "a skip on a day the repeat doesn't fall on does nothing",
    run: () => interpret("no game night dec 4", { actions: [{ action: "updateEvent", event: "E1", skip: true, date: "2026-12-04", when: "dec 4" }] }, [gameNight]),
    expect: { actions: [] },
  },
  // Reflect 2026-11-23: in a text where each date comes before its items, each item goes on the date before it.
  {
    name: "a date-first list puts each item on the date written before it",
    run: () =>
      interpret("Thursday, November 19 haircut 9 AM vet 3 o'clock November 21 coffee Dana noon Saturday, November 28 10 AM book club maybe", {
        actions: [
          { action: "createEvent", title: "Haircut", date: "2026-11-19", when: "Thursday, November 19", time: "09:00" },
          { action: "createEvent", title: "Vet", date: "2026-11-21", when: "November 21", time: "15:00" },
          { action: "createEvent", title: "Coffee Dana", date: "2026-11-17", time: "12:00" },
          { action: "createEvent", title: "Book club", date: "2026-11-28", when: "Saturday, November 28", time: "10:00" },
        ],
      }),
    expect: {
      actions: [
        { type: "createEvent", title: "Haircut", localDateTime: "2026-11-19T09:00", appointment: true },
        { type: "createEvent", title: "Vet", localDateTime: "2026-11-19T15:00", appointment: true },
        { type: "createEvent", title: "Coffee Dana", localDateTime: "2026-11-21T12:00" },
        { type: "createEvent", title: "Book club", localDateTime: "2026-11-28T10:00" },
      ],
    },
  },
  {
    name: "a date after its item keeps that date (\"essay due 11/30\")",
    run: () =>
      interpret("11/24 quiz, essay due 11/30", {
        actions: [
          { action: "createEvent", title: "Quiz", date: "2026-11-24", when: "11/24" },
          { action: "createEvent", title: "Essay", date: "2026-11-30", when: "11/30" },
        ],
      }),
    expect: {
      actions: [
        { type: "createEvent", title: "Quiz", localDateTime: "2026-11-24T23:59", allDay: true },
        { type: "createEvent", title: "Essay", localDateTime: "2026-11-30T23:59", allDay: true },
      ],
    },
  },
  // #531: a named month or a stretch between two dates shows only those days.
  {
    name: "a named month reads as that stretch",
    run: () => interpret("whats in january", { actions: [{ action: "readEvents", from: "2027-01-01", to: "2027-01-31" }] }),
    expect: { actions: [{ type: "readEvents", from: "2027-01-01", through: "2027-01-31" }] },
  },
  {
    name: "\"between now and march\" runs from today through March 31",
    run: () => interpret("anything between now and march", { actions: [{ action: "readEvents", from: "2026-11-17", to: "2027-03-31" }] }),
    expect: { actions: [{ type: "readEvents", from: "2026-11-17", through: "2027-03-31" }] },
  },
  {
    name: "a stretch that began in the past starts today",
    run: () => interpret("what's in november", { actions: [{ action: "readEvents", from: "2026-11-01", to: "2026-11-30" }] }),
    expect: { actions: [{ type: "readEvents", from: "2026-11-17", through: "2026-11-30" }] },
  },
  {
    name: "\"next month\" reads as that month's stretch",
    run: () => interpret("whats next month", { actions: [{ action: "readEvents", from: "2026-12-01", to: "2026-12-31" }] }),
    expect: { actions: [{ type: "readEvents", from: "2026-12-01", through: "2026-12-31" }] },
  },
  {
    name: "a stretch the text doesn't name is the plain list",
    run: () => interpret("whats coming up", { actions: [{ action: "readEvents", from: "2026-11-17", to: "2027-03-31" }] }),
    expect: { actions: [{ type: "readEvents" }] },
  },
  {
    name: "a stretch that ends before it starts, or before today, is dropped",
    run: () => interpret("whats in march", { actions: [{ action: "readEvents", from: "2027-03-31", to: "2027-03-01" }] }),
    expect: { actions: [{ type: "readEvents" }] },
  },
  {
    name: "a stretch over a year long is dropped",
    run: () => interpret("anything until march", { actions: [{ action: "readEvents", from: "2026-11-17", to: "2028-03-31" }] }),
    expect: { actions: [{ type: "readEvents" }] },
  },
  // #598: a done that names a saved item without its label is that item's done.
  {
    name: "a done naming one saved item exactly, with no label, marks that item",
    run: () => interpret("completed that one", { actions: [{ action: "updateEvent", title: "Buy stamps", done: true }] }, [quiz, stamps]),
    expect: { actions: [{ type: "updateEvent", eventId: "stamps", done: true }] },
  },
  // #747: "next <today's weekday>" is a week out; a day of the month with its weekday is that date.
  {
    name: "\"next tuesday\" texted on a Tuesday is a week out, whatever the model says",
    run: () => interpret("dentist next tuesday 3pm", { actions: [{ action: "createEvent", title: "Dentist", date: "2026-11-26", when: "next tuesday", time: "15:00" }] }),
    expect: { actions: [{ type: "createEvent", title: "Dentist", localDateTime: "2026-11-24T15:00", appointment: true }] },
  },
  {
    name: "a day of the month with its weekday is that date, not the next such weekday",
    run: () => interpret("haircut the 1st, a Tuesday at 2pm", { actions: [{ action: "createEvent", title: "Haircut", date: "2026-11-24", when: "tuesday", time: "14:00" }] }),
    expect: { actions: [{ type: "createEvent", title: "Haircut", localDateTime: "2026-12-01T14:00", appointment: true }] },
  },
  // #748: "just ..." takes back only the other copies of what it names, and keeps anything else.
  {
    name: "a take-back deletes the other copies of what it names, never what it doesn't name",
    run: async () => {
      const cake = (id: string, date: string): KnownEvent => ({ id, title: "Pick up cake", localDateTime: `${date}T23:59`, done: false, allDay: true });
      const party: KnownEvent = { id: "party", title: "Party", localDateTime: "2026-11-30T23:59", done: false, allDay: true };
      const added = { text: "cake on the 19th, 24th and 26th, and the party", reply: "Added: ..." };
      const deletes = { actions: [{ action: "deleteEvent", event: "E2" }, { action: "deleteEvent", event: "E3" }, { action: "deleteEvent", event: "E4" }] };
      const events = [cake("cake1", "2026-11-19"), cake("cake2", "2026-11-24"), cake("cake3", "2026-11-26"), party];
      const named = await interpret("sorry just remind me on the 19th to pick up cake", deletes, events, TUESDAY, added);
      // With no copies of what it names among the deletes, the model's deletes stand.
      const other = await interpret("sorry just the cake", { actions: [{ action: "deleteEvent", event: "E4" }] }, events, TUESDAY, added);
      return [named, other];
    },
    expect: [{ actions: [{ type: "deleteEvent", eventId: "cake2" }, { type: "deleteEvent", eventId: "cake3" }] }, { actions: [{ type: "deleteEvent", eventId: "party" }] }],
  },
  // #737: a pasted list's items keep their own dates and one-line titles.
  {
    name: "in a list of dates, an item given only a time takes the date written before it",
    run: () => interpret("SWIM November 20 9 AM November 23 3 PM SWIM Kowalski 5 PM November 25 vet 11 AM", { actions: [{ action: "createEvent", title: "SWIM Kowalski", time: "17:00" }] }),
    expect: { actions: [{ type: "createEvent", title: "SWIM Kowalski", localDateTime: "2026-11-23T17:00" }] },
  },
  {
    name: "a title the model joined across lines keeps its last line",
    run: () => interpret("November 21. buy stamps\n\nCall aunt Rosa this week", { actions: [{ action: "createEvent", title: "Week\n\nCall aunt Rosa" }] }),
    expect: { actions: [{ type: "createEvent", title: "Call aunt Rosa" }] },
  },
  // #601: a done with only a to-do word never asks the model, which called "to do list done" chit-chat.
  {
    name: "\"to do list done\" is a done for the to-do word, whatever the model says",
    run: () => interpret("to do list done", { chitChat: true }, [quiz, stamps]),
    expect: { actions: [{ type: "updateEvent", eventId: null, title: "To do", done: true }] },
  },
  // #524: a question about saved items by name answers with each one it could be.
  {
    name: "a question about an item by name keeps the user's words and every event it could be",
    run: () => interpret("When is my Dentist appt?", { actions: [{ action: "readEvents", title: "dentist appt", events: ["E2", "E9"] }] }, [quiz, dentist]),
    expect: { actions: [{ type: "readEvents", title: "Dentist appt", eventIds: ["dentist"] }] },
  },
  {
    name: "a question about an item by name with nothing saved by it keeps the words, with no events",
    run: () => interpret("when is my eye doctor appt", { actions: [{ action: "readEvents", title: "eye doctor appt", events: [] }] }, [quiz, dentist]),
    expect: { actions: [{ type: "readEvents", title: "eye doctor appt", eventIds: [] }] },
  },
  {
    name: "a name that isn't in the text, or is the whole list, is the plain list",
    run: async () => [
      await interpret("whats coming up", { actions: [{ action: "readEvents", title: "dentist", events: ["E2"] }] }, [quiz, dentist]),
      await interpret("show me everything", { actions: [{ action: "readEvents", title: "everything", events: [] }] }, [quiz, dentist]),
    ],
    expect: [{ actions: [{ type: "readEvents" }] }, { actions: [{ type: "readEvents", days: "all" }] }],
  },
  // #1241: a repeat we can't do yet is said so, even when the AI leaves it out.
  {
    name: "\"every 6 weeks\" says it can't repeat, whatever the AI answers",
    run: async () => [
      await interpret("haircut every 6 weeks", { actions: [{ action: "createEvent", title: "Haircut" }] }),
      await interpret("haircut every 6 weeks", { actions: [{ action: "createEvent", title: "Haircut", repeat: "other" }] }),
    ],
    expect: [0, 1].map(() => ({ actions: [{ type: "createEvent", title: "Haircut", unsupportedRepeat: true }] })),
  },
  {
    name: "a repeat we can do, or one of two things added, gets no note that it can't",
    run: async () => [
      await interpret("trash every other tues", { actions: [{ action: "createEvent", title: "Trash", repeat: "biweekly", days: ["Tuesday"] }] }),
      await interpret("haircut every 6 weeks, buy milk", { actions: [{ action: "createEvent", title: "Haircut" }, { action: "createEvent", title: "Buy milk" }] }),
    ],
    expect: [
      { actions: [{ type: "createEvent", title: "Trash", localDateTime: "2026-11-17T23:59", repeat: "biweekly:2", allDay: true }] },
      { actions: [{ type: "createEvent", title: "Haircut" }, { type: "createEvent", title: "Buy milk" }] },
    ],
  },
  // #1242: a busy AI is asked again after a wait that grows; any other failure is asked again once, right away, as before.
  {
    name: "a busy AI is asked again after longer and longer waits, up to 5 times",
    run: async () => {
      const ask = async (failures: string[]) => {
        const waits: number[] = [];
        let asked = 0;
        const run = async () => {
          const failure = failures[asked++];
          if (failure) throw new Error(failure);
          return { response: { actions: [{ action: "createEvent", title: "Milk" }] } };
        };
        const answer = await workersAiInterpreter({ run } as unknown as Ai, async (ms) => void waits.push(ms))
          .interpret("milk", { localNow: TUESDAY, events: [] })
          .then(({ actions }) => actions.length, () => "failed");
        return { answer, asked, waited: waits.length, growing: waits.every((ms, i) => !i || ms > waits[i - 1]) };
      };
      const busy = "3040: Capacity temporarily exceeded, please try again.";
      return [await ask([busy, busy]), await ask(Array(9).fill(busy)), await ask(["5000: something broke"])];
    },
    expect: [
      { answer: 1, asked: 3, waited: 1, growing: true },
      { answer: "failed", asked: 6, waited: 4, growing: true },
      { answer: 1, asked: 2, waited: 0, growing: true },
    ],
  },
  // #1260: DeepSeek answers first, and the backup steps in right away on busy, failure, slowness or an unreadable answer.
  {
    name: "DeepSeek answers first with low reasoning effort, and the backup is never asked",
    run: async () => {
      const { asked, inputs, result } = await askModels(
        async () => milk,
        async () => ({ response: { actions: [{ action: "createEvent", title: "Backup milk" }] } }),
      );
      return { asked, reasoning_effort: inputs[0].reasoning_effort, actions: result.actions };
    },
    expect: { asked: [DEEPSEEK], reasoning_effort: "low", actions: [{ type: "createEvent", title: "Milk" }] },
  },
  {
    name: "a busy DeepSeek asks the backup right away",
    run: async () => {
      const { asked, waits, result } = await askModels(
        async () => {
          throw new Error("429: Too many requests");
        },
        async () => milk,
      );
      return { asked, waits, actions: result.actions };
    },
    expect: { asked: [DEEPSEEK, BACKUP], waits: [], actions: [{ type: "createEvent", title: "Milk" }] },
  },
  {
    name: "a failed DeepSeek asks the backup right away",
    run: async () => {
      const { asked, waits, result } = await askModels(
        async () => {
          throw new Error("5000: something broke");
        },
        async () => milk,
      );
      return { asked, waits, actions: result.actions };
    },
    expect: { asked: [DEEPSEEK, BACKUP], waits: [], actions: [{ type: "createEvent", title: "Milk" }] },
  },
  {
    name: "a slow DeepSeek asks the backup right away",
    run: async () => {
      const { asked, waits, result } = await askModels(() => new Promise<never>(() => {}), async () => milk, 5);
      return { asked, waits, actions: result.actions };
    },
    expect: { asked: [DEEPSEEK, BACKUP], waits: [], actions: [{ type: "createEvent", title: "Milk" }] },
  },
  {
    name: "an unreadable DeepSeek answer asks the backup right away",
    run: async () => {
      const { asked, waits, result } = await askModels(async () => ({ response: "!" }), async () => milk);
      return { asked, waits, actions: result.actions };
    },
    expect: { asked: [DEEPSEEK, BACKUP], waits: [], actions: [{ type: "createEvent", title: "Milk" }] },
  },
  {
    name: "when DeepSeek fails, the backup still waits out its busy answers",
    run: async () => {
      let backupCalls = 0;
      const { asked, waits, result } = await askModels(
        async () => {
          throw new Error("5000: something broke");
        },
        async () => {
          if (backupCalls++ < 2) throw new Error("3040: Capacity temporarily exceeded, please try again.");
          return milk;
        },
      );
      const bounds = [
        [2_000, 2_500],
        [5_000, 6_250],
      ];
      return { asked, waits: waits.map((ms, i) => ms >= bounds[i][0] && ms <= bounds[i][1]), actions: result.actions };
    },
    expect: { asked: [DEEPSEEK, BACKUP, BACKUP, BACKUP], waits: [true, true], actions: [{ type: "createEvent", title: "Milk" }] },
  },
  // #566: "actually put it back" right after a delete restores the date the delete reply carried, even when the AI leaves it out.
  {
    name: "\"put it back\" after a timed delete brings it back at its date and time",
    run: () =>
      interpret("actually put it back", { actions: [{ action: "createEvent", title: "Piano lesson" }] }, [], TUESDAY, {
        text: "rm piano lesson",
        reply: "Deleted: Sat, Nov 21, 10:00 AM: Piano lesson",
      }),
    expect: { actions: [{ type: "createEvent", title: "Piano lesson", localDateTime: "2026-11-21T10:00", appointment: true }] },
  },
  {
    name: "\"put it back\" after an all-day delete brings it back all day on its date",
    run: () =>
      interpret("put it back", { actions: [{ action: "createEvent", title: "Pack for Orlando" }] }, [], TUESDAY, {
        text: "rm pack for orlando",
        reply: "Deleted: Sat, Nov 21: Pack for Orlando",
      }),
    expect: { actions: [{ type: "createEvent", title: "Pack for Orlando", localDateTime: "2026-11-21T23:59", allDay: true }] },
  },
  {
    name: "\"put it back\" after a to-do delete brings it back with no date",
    run: () =>
      interpret("put it back", { actions: [{ action: "createEvent", title: "Buy stamps" }] }, [], TUESDAY, {
        text: "rm buy stamps",
        reply: "Deleted: To do: Buy stamps",
      }),
    expect: { actions: [{ type: "createEvent", title: "Buy stamps" }] },
  },
  {
    name: "\"add milk\" right after a delete is not given the deleted date",
    run: () =>
      interpret("add milk", { actions: [{ action: "createEvent", title: "Milk" }] }, [], TUESDAY, {
        text: "rm piano lesson",
        reply: "Deleted: Sat, Nov 21, 10:00 AM: Piano lesson",
      }),
    expect: { actions: [{ type: "createEvent", title: "Milk" }] },
  },
  {
    name: "a date the person texts themselves wins over the deleted one",
    run: () =>
      interpret("actually put it back tomorrow 3pm", { actions: [{ action: "createEvent", title: "Piano lesson", date: "2026-11-18", when: "tomorrow", time: "15:00" }] }, [], TUESDAY, {
        text: "rm piano lesson",
        reply: "Deleted: Sat, Nov 21, 10:00 AM: Piano lesson",
      }),
    expect: { actions: [{ type: "createEvent", title: "Piano lesson", localDateTime: "2026-11-18T15:00", appointment: true }] },
  },
  {
    name: "a feature request keeps feature true",
    run: () => interpret("make me a study plan for finals", { actions: [{ action: "createFeedback", body: "make me a study plan for finals", feature: true }] }),
    expect: { actions: [{ type: "createFeedback", body: "make me a study plan for finals", feature: true }] },
  },
  {
    name: "only feature true marks a feature request",
    run: () =>
      interpret("make me a study plan for finals", {
        actions: [
          { action: "createFeedback", body: "make me a study plan for finals", feature: false },
          { action: "createFeedback", body: "split my assignments across days", feature: "true" },
          { action: "createFeedback", body: "send my list three times a day", feature: 1 },
        ],
      }),
    expect: {
      actions: [
        { type: "createFeedback", body: "make me a study plan for finals" },
        { type: "createFeedback", body: "split my assignments across days" },
        { type: "createFeedback", body: "send my list three times a day" },
      ],
    },
  },
];

let failed = 0;
for (const testCase of cases) {
  const actual = JSON.stringify(await testCase.run());
  const ok = actual === JSON.stringify(testCase.expect);
  if (!ok) failed++;
  console.log(`${ok ? "pass" : "FAIL"}  ${testCase.name}${ok ? "" : `: got ${actual}`}`);
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
