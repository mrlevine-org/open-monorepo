// What the AI should do with each text. /reflect adds a case here for every real miss, so a fixed miss stays fixed.
//
// The AI sees six sample events (set in src/index.ts, /test-interpret):
//   "dentist" in 2 days at 15:00, "essay" in 5 days at 09:00, "soccer" (Soccer Practice) in 6 days at 17:30,
//   "meds" (Meds), a daily habit, "coffee" (Coffee with Jon) in 9 days at 10:00, "hotel" (Book hotel in Tampa), a to-do,
//   and "choir" (Choir), weekly, next in 4 days at 19:00.
// Dates are relative to today, so the suite works on any day.

import { any, date, dayAfter, monthDay, nextDate, nextMonthly, nextTime, nextWeekday, nextWeekly, onWeekday, present, shortDate, slash, weekdayName, type Case } from "./helpers.ts";

// A "YYYY-MM-DD" as people write it in a pasted list, e.g. "Friday, November 13".
const longDate = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });

// A "YYYY-MM-DD" as a run-on pasted list writes it, e.g. "December 21".
const plainDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric" });
type Made = { title?: string; localDateTime?: string };
const ordinal = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");

// The words hide or show copies, in any case.
const words = (...expected: string[]) => (actual: unknown) =>
  Array.isArray(actual) && actual.length === expected.length && actual.every((word, i) => String(word).toLowerCase() === expected[i].toLowerCase());

export const cases: Case[] = [
  // createEvent
  { text: "orthodontist tues 3pm", expect: [{ type: "createEvent", title: "Orthodontist", localDateTime: nextWeekly(["Tuesday"], "15:00") }] },
  { text: "english paper due friday", expect: [{ type: "createEvent", title: "English paper", localDateTime: `${nextWeekday("Friday")}T23:59`, allDay: true }] },
  // Suggested on the page a school without the Canvas key sends the student to (2026-10-28).
  { text: "bio essay due fri", expect: [{ type: "createEvent", title: "Bio essay", localDateTime: `${nextWeekday("Friday")}T23:59`, allDay: true }] },
  { text: "math test tmrw 10am", expect: [{ type: "createEvent", title: "Math test", localDateTime: `${date(1)}T10:00` }] },
  // Dates are a few weeks ahead, since a month and day that passed in the last 2 months is left off (reflect 2026-11-15).
  { text: `chem final ${monthDay(date(25)).replace(/^(\w{3})\w*/, "$1").toLowerCase()} at 8am`, expect: [{ type: "createEvent", title: "Chem final", localDateTime: `${date(25)}T08:00` }] },
  { text: `dr appt ${slash(date(20))} at 2:15`, expect: [{ type: "createEvent", title: any, localDateTime: `${date(20)}T14:15` }] },
  // A weekday next to a date means that date, not the next such weekday (reflect 2026-11-10: a lunch a week early)
  { text: "brunch with Pat wed Dec 30. 11:30", expect: [{ type: "createEvent", title: any, localDateTime: `${nextDate(12, 30)}T11:30`, appointment: any }] },
  // A holiday word isn't put back on the title as a verb (reflect 2026-11-10: "Xmas Put $800 on credit")
  { text: "$600 after Thanksgiving move $500 to savings", expect: [{ type: "createEvent", title: (title: unknown) => /\$500 to savings/i.test(String(title)) && !/^thanksgiving\b/i.test(String(title)), localDateTime: any, allDay: any }] },
  { text: "pay phone bill by the 1st", expect: [{ type: "createEvent", title: any, localDateTime: `${nextDate(null, 1)}T23:59`, allDay: true }] },
  // Titles keep the user's words, "Go to" included (reflect 2026-10-23, second)
  { text: "Go to Target on Saturday", expect: [{ type: "createEvent", title: "Go to Target", localDateTime: `${nextWeekday("Saturday")}T23:59`, allDay: true }] },
  // A to-do's verb stays: "Eye exam" alone reads like it's already booked (reflect 2026-10-27)
  {
    text: "Urgent: Make Eye Doctor Appt",
    oneOf: [[{ type: "createEvent", title: "Make Eye Doctor Appt" }], [{ type: "createEvent", title: "Urgent: Make Eye Doctor Appt" }]],
  },
  // "Cancel" something that isn't on the list is a task to do, not a delete (reflect 2026-10-30: it got "Sorry")
  { text: "Cancel piano lesson Friday morning", expect: [{ type: "createEvent", title: (title: unknown) => /^cancel piano lesson$/i.test(String(title)), localDateTime: onWeekday("Friday"), allDay: any }] },
  // A "cancel" title loses its day word (reflect 2026-11-12)
  { text: "cancel tuesday lara", expect: [{ type: "createEvent", title: (title: unknown) => /^cancel lara$/i.test(String(title)), localDateTime: onWeekday("Tuesday"), allDay: any }] },
  // A title keeps what it's about, not just the verb (reflect 2026-10-30: it was cut to its first two words)
  { text: "Call the vet friday morning about the checkup at 2 PM", expect: [{ type: "createEvent", title: (title: unknown) => /call the vet.*checkup/i.test(String(title)), localDateTime: onWeekday("Friday"), allDay: any }] },
  // Something they go to is an appointment, so the reminder tip waits for a day with one; a task with a time isn't
  // (tips by moment, 2026-11-02). Code's word list misses "hairdresser", so this one is the model's.
  { text: "hairdresser thurs 4pm", expect: [{ type: "createEvent", title: "Hairdresser", localDateTime: nextWeekly(["Thursday"], "16:00"), appointment: true }] },
  // A spaced "am" is a time word, not a verb to put back (reflect 2026-11-06, second: "Am Faculty meeting")
  { text: "Thursday 7:45 am staff huddle", expect: [{ type: "createEvent", title: "Staff huddle", localDateTime: nextWeekly(["Thursday"], "07:45"), appointment: any }] },
  { text: "pay the water bill fri 3pm", expect:[{ type: "createEvent", title: "Pay the water bill", localDateTime: nextWeekly(["Friday"], "15:00"), appointment: undefined }] },
  // Once came back as 2,048 "!" (reflect 2026-10-23, second)
  { text: `Pack for Denver on ${monthDay(date(20))}`, expect: [{ type: "createEvent", title: "Pack for Denver", localDateTime: `${date(20)}T23:59`, allDay: true }] },

  // A time but no date: the next time that hour comes (reflect 2026-10-23, second)
  { text: "lunch with sam 12:30", expect: [{ type: "createEvent", title: "Lunch with sam", localDateTime: nextTime("12:30") }] },

  // Obvious habits repeat daily (reflect 2026-10-23, second). With a time they also get a reminder text without "remind me";
  // with no time they stay a to-do (2026-10-24).
  { text: "Night vitamins 9:15", expect: [{ type: "createEvent", title: "Night vitamins", localDateTime: nextTime("21:15"), repeat: present, remind: true }] },
  { text: "remind me to take my vitamins", expect: [{ type: "createEvent", title: "Take my vitamins" }] },
  { text: "took my meds", expect: [{ type: "updateEvent", eventId: "meds", done: true }] },
  { text: "stop the meds reminder", expect: [{ type: "deleteEvent", eventId: "meds" }] },

  // No date: a to-do, saved without localDateTime (reflect 2026-10-23)
  { text: "add \"email professor about extension\"", expect: [{ type: "createEvent", title: "Email professor about extension" }] },
  { text: "remind me to water the plants", expect: [{ type: "createEvent", title: "Water the plants" }] },
  // HELP's tip 2 suggests it (reflect Nov 19 slice 8); its "bought stamps" is replayed in tests/interpreter.
  { text: "buy stamps", expect: [{ type: "createEvent", title: "Buy stamps" }] },

  // Reminders: "remind me" with a date or time also texts at that time (reflect 2026-10-23)
  { text: "remind me to call mom at 6pm today", expect: [{ type: "createEvent", title: "Call mom", localDateTime: `${date(0)}T18:00`, remind: true }] },
  { text: "remind me tmrw to call the bank", expect: [{ type: "createEvent", title: "Call the bank", localDateTime: `${date(1)}T23:59`, allDay: true, remind: true }] },
  { text: "ping me tmrw 7am to leave for the airport", expect: [{ type: "createEvent", title: any, localDateTime: `${date(1)}T07:00`, remind: true }] },
  { text: "remind me about the dentist", expect: [{ type: "updateEvent", eventId: "dentist", remind: "early" }] },
  // "Remind me" about an appointment texts an hour before, not when they should already be there (2026-10-27)
  { text: `Remind me dentist appt ${slash(date(12))} @ 11`, expect: [{ type: "createEvent", title: "Dentist appt", localDateTime: `${date(12)}T11:00`, remind: "early" }] },

  // readEvents
  { text: "whats coming up", expect: [{ type: "readEvents" }] },
  { text: "whats on my plate this week?", expect: [{ type: "readEvents", days: (days: unknown) => days === undefined || (typeof days === "number" && days >= 1 && days <= 7) }] },
  { text: "show me the next 3 weeks", expect: [{ type: "readEvents", days: 21 }] },
  { text: "can u show me all my stuff", expect: [{ type: "readEvents", days: "all" }] },
  // A question about one date shows that day: the 7-day list ended a day before the date asked about (reflect 2026-10-29)
  { text: `do i have anything on ${shortDate(date(10)).split(", ")[1].toLowerCase()}`, expect: [{ type: "readEvents", date: date(10) }] },
  { text: "what do i have tomorrow?", expect: [{ type: "readEvents", date: date(1) }] },
  { text: "anything going on saturday", expect: [{ type: "readEvents", date: nextWeekday("Saturday") }] },
  // "Completed to do" with one to-do: it's done, either by its label or as a to-do word the app reads (#598)
  {
    text: "completed to do",
    expect: [{ type: "updateEvent", eventId: (id: unknown) => id === "hotel" || id === null, title: (title: unknown) => title === undefined || /^(my |the )?(to[\s-]?dos?|tasks?)( list)?$/i.test(String(title)), done: true }],
  },
  // "To do list done" is the same, with "list" in the to-do word (#601)
  {
    text: "to do list done",
    expect: [{ type: "updateEvent", eventId: (id: unknown) => id === "hotel" || id === null, title: (title: unknown) => title === undefined || /^(my |the )?(to[\s-]?dos?|tasks?)( list)?$/i.test(String(title)), done: true }],
  },
  // A question about one item by name answers with it, even past the 7-day list (#524)
  { text: "when is my dentist appointment?", expect: [{ type: "readEvents", title: any, eventIds: (ids: unknown) => JSON.stringify(ids) === '["dentist"]' }] },
  { text: "what time is coffee with jon", expect: [{ type: "readEvents", title: any, eventIds: (ids: unknown) => JSON.stringify(ids) === '["coffee"]' }] },
  { text: "when is my eye doctor appt", expect: [{ type: "readEvents", title: any, eventIds: (ids: unknown) => Array.isArray(ids) && ids.length === 0 }] },
  // A second look at Canvas items past 30 days finds one by the class's name or code (#590)
  { events: "later", text: "when is my bio final?", expect: [{ type: "readEvents", title: any, eventIds: (ids: unknown) => JSON.stringify(ids) === '["final"]' }] },
  { events: "later", text: "when is the english research paper due", expect: [{ type: "readEvents", title: any, eventIds: (ids: unknown) => JSON.stringify(ids) === '["paper"]' }] },
  { events: "later", text: "when is my mac1105 quiz", expect: [{ type: "readEvents", title: any, eventIds: (ids: unknown) => JSON.stringify(ids) === '["quiz"]' }] },
  // A done on one of them marks it (#595)
  { events: "later", text: "done with my english research paper", expect: [{ type: "updateEvent", eventId: "paper", done: true }] },
  { events: "later", text: "finished the college algebra quiz", expect: [{ type: "updateEvent", eventId: "quiz", done: true }] },
  // The second look for a near miss (#597): "bio exam" finds the final, which is titled "Final Exam".
  { events: "later", text: "when is my bio exam", expect: [{ type: "readEvents", title: any, eventIds: (ids: unknown) => JSON.stringify(ids) === '["final"]' }] },
  // Changing a Canvas item past 30 days (#596): the second look, which sends only those items, finds it.
  { events: "later", text: "remind me about my bio final", expect: [{ type: "updateEvent", eventId: "final", remind: any }] },
  { events: "later", text: "delete my bio final", expect: [{ type: "deleteEvent", eventId: "final" }] },
  { events: "later", text: "move my bio final to 4pm", expect: [{ type: "updateEvent", eventId: "final", localDateTime: (value: unknown) => String(value).endsWith("T16:00") }] },
  { events: "later", text: "when is my chem lab report due", expect: [{ type: "readEvents", title: any, eventIds: (ids: unknown) => Array.isArray(ids) && ids.length === 0 }] },
  // A named month or a stretch between two dates shows only those days (#531)
  { text: "whats in february", expect: [{ type: "readEvents", from: (from: unknown) => typeof from === "string" && from.slice(5) === "02-01", through: (to: unknown) => typeof to === "string" && /^\d{4}-02-(28|29)$/.test(to) }] },
  { text: "do i have anything next month?", expect: [{ type: "readEvents", from: (from: unknown) => typeof from === "string" && from.endsWith("-01") && from > date(0), through: (to: unknown) => typeof to === "string" && /^\d{4}-\d{2}-(28|29|30|31)$/.test(to) }] },
  { text: "anything from dec 20 to jan 5", expect: [{ type: "readEvents", from: (from: unknown) => typeof from === "string" && from.endsWith("-12-20"), through: (to: unknown) => typeof to === "string" && to.endsWith("-01-05") }] },
  { text: "anything between now and march", expect: [{ type: "readEvents", from: date(0), through: (to: unknown) => typeof to === "string" && /^\d{4}-03-31$/.test(to) }] },

  // updateEvent
  { text: "finished the essay", expect: [{ type: "updateEvent", eventId: "essay", done: true }] },
  // Past events are deleted as they pass, so a late "done" still gets its win (reflect 2026-10-25)
  { text: "finished my piano lesson", expect: [{ type: "updateEvent", eventId: null, title: "Piano lesson", done: true }] },
  // On the day the sample event already falls on that weekday, the move changes nothing, so no action is right. On a Wednesday
  // after 3 PM, "wed" is next week's (reflect 2026-12-16: the case expected today and missed every round).
  { text: "dentist moved to wed", expect: nextWeekly(["Wednesday"], "15:00") === `${date(2)}T15:00` ? [] : [{ type: "updateEvent", eventId: "dentist", localDateTime: nextWeekly(["Wednesday"], "15:00") }] },
  // "The night before" is 8 PM the evening before (Mr. Levine, 2026-12-17); code sets the time, the AI only has to ask for a reminder.
  { text: "remind me the night before about the dentist", expect: [{ type: "updateEvent", eventId: "dentist", remind: (value: unknown) => typeof value === "object" && value !== null && (value as { at?: string }).at === `${date(1)}T20:00` }] },
  { text: "move dentist to fri at 4:30pm", expect: [{ type: "updateEvent", eventId: "dentist", localDateTime: `${nextWeekday("Friday")}T16:30` }] },
  { text: "rename soccer practice to soccer game", expect: [{ type: "updateEvent", eventId: "soccer", title: "Soccer game" }] },
  // A new time for an event named by its date and a few of its words keeps its title: it was once cut to those words
  // (reflect 2026-11-05). Code keeps the saved title when the new one only drops words (src/core/copies.ts).
  {
    text: `Change ${new Date(`${date(6)}T12:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" })} to soccer 6:00pm`,
    expect: [{ type: "updateEvent", eventId: "soccer", localDateTime: `${date(6)}T18:00`, title: (title: unknown) => title === undefined || /^soccer( practice)?$/i.test(String(title)) }],
  },

  // deleteEvent
  { text: "soccer is cancelled", expect: [{ type: "deleteEvent", eventId: "soccer" }] },
  { text: "cancel dentist and soccer", expect: [{ type: "deleteEvent", eventId: "dentist" }, { type: "deleteEvent", eventId: "soccer" }] },
  // "rm" shorthand (reflect 2026-10-24; that miss was the "all !" glitch, so this case guards the shorthand itself)
  { text: "rm soccer", expect: [{ type: "deleteEvent", eventId: "soccer" }] },
  // "Take off" an item removes it, even voice-typed as "takeoff by" (#602: it added a second to-do)
  { text: "take off book hotel", expect: [{ type: "deleteEvent", eventId: "hotel" }] },
  { text: "Takeoff by book hotel in Tampa", expect: [{ type: "deleteEvent", eventId: "hotel" }] },
  { text: "take the hotel off my list", expect: [{ type: "deleteEvent", eventId: "hotel" }] },
  // Undoing a delete brings the event back with its date, which the delete reply carries (reflect 2026-10-25)
  {
    previous: { text: "rm piano lesson", reply: `Deleted: ${shortDate(nextWeekday("Saturday"))}, 10:00 AM: Piano lesson` },
    text: "actually put it back",
    expect: [{ type: "createEvent", title: "Piano lesson", localDateTime: `${nextWeekday("Saturday")}T10:00` }],
  },

  // createFeedback
  { text: "this app is awesome, add dark mode", expect: [{ type: "createFeedback", body: any }] },
  { text: "make me a study plan for finals", expect: [{ type: "createFeedback", body: any, feature: true }] },
  { text: "split my assignments across days", expect: [{ type: "createFeedback", body: any, feature: true }] },
  { text: "make a study plan fri", expect: [{ type: "createEvent", title: any, localDateTime: onWeekday("Friday"), allDay: true }] },

  // updateUser
  {
    // One settings change or two in a row: same result.
    text: "text me at 7am instead and skip weekends",
    oneOf: [
      [{ type: "updateUser", changes: { sendTime: "07:00", skipDays: [0, 6] } }],
      [{ type: "updateUser", changes: { sendTime: "07:00" } }, { type: "updateUser", changes: { skipDays: [0, 6] } }],
    ],
  },
  { text: "i moved to california", expect: [{ type: "updateUser", changes: { timeZone: "America/Los_Angeles" } }] },
  { text: "stop texting me on saturdays", expect: [{ type: "updateUser", changes: { skipDays: [6] } }] },
  // Greeting and name (roadmap step 9, 2026-10-30). A greeting that ends with what to call them splits into the two
  // (decided 2026-10-30); "greet me with hey jordan" is the name tip's phrase.
  { text: "greet me with hey jordan", expect: [{ type: "updateUser", changes: { greeting: "Hey", name: "Jordan" } }] },
  { text: "call me jordan", expect: [{ type: "updateUser", changes: { name: "Jordan" } }] },
  // Max items and show class (roadmap step 9, 2026-10-30).
  { text: "only show me 3 things a day", expect: [{ type: "updateUser", changes: { maxItems: 3 } }] },
  { text: "no limit on how many things my daily text lists", expect: [{ type: "updateUser", changes: { maxItems: 0 } }] },
  { text: "stop showing class names", expect: [{ type: "updateUser", changes: { showClass: false } }] },
  { text: "start my list with yo", expect: [{ type: "updateUser", changes: { greeting: "Yo" } }] },
  { text: "greet me with good morning sunshine!", expect: [{ type: "updateUser", changes: { greeting: "Good morning", name: "Sunshine" } }] },
  // Hiding by text (Canvas slice 8a, 2026-10-29): the AI copies the words, code matches them. "hide ENC1101" is the
  // tip's phrase, and "show ENC1101" the hidden reply's.
  { text: "hide ENC1101", expect: [{ type: "updateUser", changes: { hide: words("ENC1101") } }] },
  { text: "show ENC1101", expect: [{ type: "updateUser", changes: { show: words("ENC1101") } }] },
  { text: "hide peer reviews", expect: [{ type: "updateUser", changes: { hide: words("peer reviews") } }] },
  // "bio class" hides the same as "bio": code drops a trailing "class" (hiding.ts).
  { text: "i dont need my bio class on there anymore", oneOf: [[{ type: "updateUser", changes: { hide: words("bio") } }], [{ type: "updateUser", changes: { hide: words("bio class") } }]] },
  { text: "stop showing me discussions and pages", expect: [{ type: "updateUser", changes: { hide: words("discussions", "pages") } }] },
  // Canvas slice 8b (2026-10-29): groups, single hidden items, and the list of what's hidden ("what's hidden?" is the tip's
  // phrase, and "show club fair" the hidden reply's).
  { text: "hide my bio study group", expect: [{ type: "updateUser", changes: { hide: words("bio study group") } }] },
  { text: "show club fair", expect: [{ type: "updateUser", changes: { show: words("club fair") } }] },
  { text: "what's hidden?", expect: [{ type: "readEvents", hidden: true }] },
  { text: "what did i hide", expect: [{ type: "readEvents", hidden: true }] },
  // A bare digest hour: 5 through 11 is AM, 12 through 4 is PM (reflect 2026-10-23, second)
  { text: "move my daily text to 7", expect: [{ type: "updateUser", changes: { sendTime: "07:00" } }] },
  { text: "send my list at 3", expect: [{ type: "updateUser", changes: { sendTime: "15:00" } }] },
  // A follow-up only makes sense with the text before it (reflect 2026-10-23, second)
  {
    previous: { text: "move my texts to 9", reply: "Settings updated: daily text at 9:00 AM" },
    text: "no 9pm",
    expect: [{ type: "updateUser", changes: { sendTime: "21:00" } }],
  },
  {
    previous: { text: "dentist is at 4 now", reply: "Moved: Dentist to 4:00 PM" },
    text: "sorry 5",
    expect: [{ type: "updateEvent", eventId: "dentist", localDateTime: `${date(2)}T17:00` }],
  },
  // "It" after an event was just updated means that event, even with a name in the text: it once renamed the user
  // (reflect 2026-11-02)
  {
    previous: { text: "Change the spelling to Jon", reply: `Updated: ${shortDate(date(9))}, 10:00 AM: Coffee with Jon` },
    text: "Change it back to John",
    expect: [{ type: "updateEvent", eventId: "coffee", title: (title: unknown) => /john/i.test(String(title)) }],
  },
  // A follow-up changes what was just added or sent, never adds a new item (#748, reflect 2026-12-12)
  {
    previous: { text: `dentist ${weekdayName(date(2)).toLowerCase()} 3pm`, reply: `Added: ${shortDate(date(2))}, 3:00 PM: Dentist` },
    text: `Correction ${slash(date(3))} 1pm`,
    expect: [{ type: "updateEvent", eventId: "dentist", localDateTime: `${date(3)}T13:00` }],
  },
  {
    previous: {
      text: "remind me about coffee with jon and the essay",
      reply: `Added: ${shortDate(date(9))}, 10:00 AM: Coffee with Jon. I'll text you then.\nAdded: ${shortDate(date(5))}, 9:00 AM: Essay. I'll text you then.`,
    },
    text: "sorry just remind me about the coffee",
    oneOf: [
      [{ type: "deleteEvent", eventId: "essay" }],
      [{ type: "updateEvent", eventId: "coffee", remind: any }, { type: "deleteEvent", eventId: "essay" }],
      [{ type: "deleteEvent", eventId: "essay" }, { type: "updateEvent", eventId: "coffee", remind: any }],
    ],
  },
  // A take-back drops the other copies of what it names, and keeps what it doesn't name (the real miss had an orientation).
  {
    events: "takeback",
    previous: {
      text: "remind me to pick up the cake, and add it to the other days too, plus the party",
      reply: [
        `Added: ${shortDate(date(3))}, 9:00 AM: Pick up cake. I'll text you then.`,
        ...[8, 10].map((days) => `Added: ${shortDate(date(days))}: Pick up cake. It'll be in your 8:00 AM list that day.`),
        `Added: ${shortDate(date(12))}: Party. It'll be in your 8:00 AM list that day.`,
      ].join("\n"),
    },
    text: `sorry just remind me on the ${Number(date(3).slice(8))}${ordinal(Number(date(3).slice(8)))} to pick up cake`,
    expect: (actions: unknown) =>
      Array.isArray(actions) &&
      actions.filter((a) => a.type === "deleteEvent").map((a) => a.eventId).sort().join() === "cake2,cake3" &&
      actions.every((a) => a.type === "deleteEvent" || (a.type === "updateEvent" && a.eventId === "cake1")),
  },
  {
    lastSent: `Good morning, here's your next 7 days:\n\n${shortDate(date(6))}, 5:30 PM\nSoccer Practice`,
    text: "Delete this reminder",
    expect: [{ type: "deleteEvent", eventId: "soccer" }],
  },
  { lastSent: "Reminder: Meds at 11:59 PM", text: "stop this one", expect: [{ type: "deleteEvent", eventId: "meds" }] },
  // A new request right after an unrelated one is read on its own.
  { previous: { text: "dentist tues 3pm", reply: "Added: Dentist" }, text: "whats coming up", expect: [{ type: "readEvents" }] },
  // Done items never show, so there's no setting to change: it's just the list (decided 2026-10-29).
  { text: "only show unfinished stuff", expect: [{ type: "readEvents" }] },

  // Several actions in one text
  {
    text: "done with essay, add bio quiz mon",
    expect: [
      { type: "updateEvent", eventId: "essay", done: true },
      { type: "createEvent", title: "Bio quiz", localDateTime: `${nextWeekday("Monday")}T23:59`, allDay: true },
    ],
  },
  {
    text: "done w dentist, essay moved to thurs, add gym tmrw 6am",
    expect: [
      { type: "updateEvent", eventId: "dentist", done: true },
      ...(nextWeekly(["Thursday"], "09:00") === `${date(5)}T09:00` ? [] : [{ type: "updateEvent", eventId: "essay", localDateTime: nextWeekly(["Thursday"], "09:00") }]),
      { type: "createEvent", title: any, localDateTime: `${date(1)}T06:00` },
    ],
  },

  // A list number arrives as its event's title in quotes ("remind me 2" -> 'remind me "Dentist"', see src/core/numbers.ts, 2026-11-01).
  // The first is what the remind tip's "remind me 2" becomes.
  { text: 'remind me "Dentist"', expect: [{ type: "updateEvent", eventId: "dentist", remind: "early" }] },
  { text: 'done "Essay"', expect: [{ type: "updateEvent", eventId: "essay", done: true }] },
  {
    text: 'delete "Soccer Practice" and "Dentist"',
    oneOf: [
      [{ type: "deleteEvent", eventId: "soccer" }, { type: "deleteEvent", eventId: "dentist" }],
      [{ type: "deleteEvent", eventId: "dentist" }, { type: "deleteEvent", eventId: "soccer" }],
    ],
  },
  { text: 'move "Dentist" to 4pm', expect: [{ type: "updateEvent", eventId: "dentist", localDateTime: `${date(2)}T16:00` }] },

  // What the digest tips tell users to text, word for word (src/core/tips.ts, 2026-10-26)
  { text: "done dentist", expect: [{ type: "updateEvent", eventId: "dentist", done: true }] },
  { text: "remind me about dentist", expect: [{ type: "updateEvent", eventId: "dentist", remind: "early" }] },
  { text: "do chores", expect: [{ type: "createEvent", title: "Do chores" }] },
  // Meds with a time and no day are a habit, but picking them up isn't (2026-10-27).
  { text: "pick up meds fri 3pm", expect: [{ type: "createEvent", title: "Pick up meds", localDateTime: `${nextWeekday("Friday")}T15:00` }] },
  { text: "vitamins 9pm", expect: [{ type: "createEvent", title: "Vitamins", localDateTime: nextTime("21:00"), repeat: present, remind: true }] },
  { text: "send my list at 7am", expect: [{ type: "updateUser", changes: { sendTime: "07:00" } }] },
  // A repeat needs words that ask for one; a plural weekday counts (2026-10-27).
  { text: "gym mondays 6pm", expect: [{ type: "createEvent", title: "Gym", localDateTime: nextWeekly(["Monday"], "18:00"), repeat: "weekly:1" }] },
  // 1 to 6 means PM, unless the text is about the morning (2026-10-27).
  { text: "leave for work tmrw morning at 6:15", expect: [{ type: "createEvent", title: any, localDateTime: `${date(1)}T06:15` }] },
  // Moving an event to 1 to 6 picks AM or PM by its old time (2026-10-27): Essay is at 9:00 AM, Dentist at 3:00 PM.
  { previous: { text: "essay due in 5 days", reply: `Added: ${shortDate(date(5))}, 9:00 AM: Essay` }, text: "6:00 not 9:00", expect: [{ type: "updateEvent", eventId: "essay", localDateTime: `${date(5)}T06:00` }] },
  { text: "dentist moved to 2", expect: [{ type: "updateEvent", eventId: "dentist", localDateTime: `${date(2)}T14:00` }] },
  // A list under a day heading is one event per line, on that day (2026-10-27).
  {
    text: "Tomorrow:\n• call the bank\n• email my professor\n• pick up dry cleaning",
    expect: [
      { type: "createEvent", title: any, localDateTime: `${date(1)}T23:59`, allDay: true },
      { type: "createEvent", title: any, localDateTime: `${date(1)}T23:59`, allDay: true },
      { type: "createEvent", title: any, localDateTime: `${date(1)}T23:59`, allDay: true },
    ],
  },
  // A date with no time is all day, even when it says so in words (2026-10-27).
  { text: `Don't forget to return the library books on ${monthDay(date(20))}, anytime`, expect: [{ type: "createEvent", title: any, localDateTime: `${date(20)}T23:59`, allDay: true }] },
  // A pasted calendar of events already saved gets "Already on your list", not "Sorry" (2026-10-27).
  {
    text: `${shortDate(date(2)).toUpperCase()}\nDentist\n3pm\n\n${shortDate(date(6)).toUpperCase()}\nSoccer Practice\n5:30pm`,
    expect: { actions: [], alreadySaved: ["dentist", "soccer"] },
  },
  { text: "gym every mon and wed 6pm", expect: [{ type: "createEvent", title: "Gym", localDateTime: nextWeekly(["Monday", "Wednesday"], "18:00"), repeat: "weekly:1,3" }] },
  // A text every workday (#1163)
  {
    text: "remind me to clock in every mon tue wed thu fri at 7:15am",
    expect: [{ type: "createEvent", title: "Clock in", localDateTime: nextWeekly(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], "07:15"), repeat: "weekly:1,2,3,4,5", remind: true }],
  },
  {
    text: "remind me to clock in every weekday at 7:15am",
    expect: [{ type: "createEvent", title: "Clock in", localDateTime: nextWeekly(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], "07:15"), repeat: "weekly:1,2,3,4,5", remind: true }],
  },
  // The shapes the habit and weekly repeat tips suggest, with the user's own title (tips by moment, 2026-11-02)
  { text: "stretch every day 7am", expect: [{ type: "createEvent", title: "Stretch", localDateTime: nextTime("07:00"), repeat: "daily", remind: true }] },
  { text: "piano lesson every tue 4pm", expect: [{ type: "createEvent", title: "Piano lesson", localDateTime: nextWeekly(["Tuesday"], "16:00"), repeat: "weekly:2" }] },
  // A repeat with no time is all day (decided 2026-10-29)
  { text: "pay rent every 1st", expect: [{ type: "createEvent", title: "Pay rent", localDateTime: nextMonthly(1, "23:59"), repeat: "monthly:1", allDay: true }] },

  // Weekly and monthly repeats (reflect 2026-10-27: a monthly request was saved as one-time)
  {
    text: "Remind me every 23rd of each month to give dogs frontline",
    expect: [{ type: "createEvent", title: "Give dogs frontline", localDateTime: nextMonthly(23, "23:59"), repeat: "monthly:23", allDay: true, remind: true }],
  },
  // Every other week (reflect 2026-10-29: a user asked for one). The second is the biweekly tip's phrase.
  { text: "trash day every other tuesday", expect: [{ type: "createEvent", title: "Trash day", localDateTime: nextWeekly(["Tuesday"], "23:59"), repeat: "biweekly:2", allDay: true }] },
  { text: "laundry every other tue 7pm", expect: [{ type: "createEvent", title: "Laundry", localDateTime: nextWeekly(["Tuesday"], "19:00"), repeat: "biweekly:2" }] },
  // The day word comes out of the title, even right before it (reflect 2026-11-01: it was saved as "Tues ...")
  { text: "I want every other thurs car washed at 10am", expect: [{ type: "createEvent", title: (title: unknown) => /^car washed$/i.test(String(title)), localDateTime: nextWeekly(["Thursday"], "10:00"), repeat: "biweekly:4" }] },
  // A repeat we can't do yet is added once, and the reply says so (2026-10-27)
  { text: "haircut every 6 weeks", expect: [{ type: "createEvent", title: "Haircut", localDateTime: any, allDay: any, unsupportedRepeat: true }] },

  // Chit-chat gets no reply, so it must not become feedback or an event (reflect 2026-10-25)
  { text: "lol", expect: "chit-chat" },
  { text: "ok thanks", expect: "chit-chat" },
  // A question about connecting gets no action, so code answers it with the connection's status (reflect 2026-11-04:
  // it got silence). Chit-chat or nothing both reach that answer; feedback or an event would hide it.
  { text: "did the link go through", oneOf: ["chit-chat", [], "how-to"] },
  // A question about how to use MyTextMate gets a short how-to reply, not "Sorry" or silence (reflect 2026-11-06: two
  // students who had just connected asked, and got one of each)
  { text: "how can I change the time of my list?", expect: "how-to" },
  { text: "can i ask you things about my classes?", expect: "how-to" },
  { text: "what can you do", expect: "how-to" },

  // Events already saved are named, not re-added, and the reply says so instead of "Sorry" (2026-10-27)
  { text: `Dentist ${shortDate(date(2))} 3pm`, expect: { actions: [], alreadySaved: ["dentist"] } },
  // A rename to the name it already has is already on the list, not "Sorry" (reflect 2026-11-10)
  { text: 'change the essay to just "essay"', expect: { actions: [], alreadySaved: ["essay"] } },
  {
    text: `Dentist ${shortDate(date(2))} 3pm, bio quiz mon`,
    expect: { actions: [{ type: "createEvent", title: "Bio quiz", localDateTime: `${nextWeekday("Monday")}T23:59`, allDay: true }], alreadySaved: ["dentist"] },
  },

  // Reflect 2026-11-17. Weekdays listed in one text stay in order, each on or after the one before ("quiz 1 Sunday quiz 2
  // Monday quiz 3 Tuesday ...", texted on a Tuesday, put quizzes 3 to 5 that week, before quiz 1).
  {
    text: "Redo bio labs over the break so lab 1 Sunday lab 2 Monday lab 3 Tuesday lab 4 Wednesday lab 5 Thursday",
    expect: [0, 1, 2, 3, 4].map((days) => ({ type: "createEvent", title: any, localDateTime: `${dayAfter(nextWeekday("Sunday"), days)}T23:59`, allDay: true })),
  },
  // "Remind me ... at 7:30" about a saved event texts at 7:30, and the event stays put ("Remind me to do module prep quiz
  // today at 11:30" went out at 12:30, an hour before the quiz's 1:30 deadline). A new task at 7:30 texts then too.
  // The model's real answer is replayed in tests/interpreter, which fails without the fix.
  {
    text: `Remind me to do the essay ${weekdayName(date(5))} at 7:30`,
    oneOf: [
      [{ type: "updateEvent", eventId: "essay", remind: { at: `${date(5)}T07:30` } }],
      [{ type: "createEvent", title: any, localDateTime: `${date(5)}T07:30`, remind: true }],
    ],
  },
  // A past-tense verb matching a saved to-do's marks it done ("ok i booked bayfront inn" added "Booked bayfront inn").
  { text: "ok i booked the hotel", expect: [{ type: "updateEvent", eventId: "hotel", done: true }] },

  // Reflect 2026-11-15. A bare time written without a colon ("1230") is a time, not dropped (it was saved all day).
  { text: "meet Jordan 1230 tomorrow", expect: [{ type: "createEvent", title: any, localDateTime: `${date(1)}T12:30` }] },
  // A place stays in the title (it was dropped twice, even when asked to add it).
  { text: "Tomorrow – meet Robin 12:30 at Library", expect: [{ type: "createEvent", title: (title: unknown) => /library/i.test(String(title)), localDateTime: `${date(1)}T12:30`, appointment: any }] },
  // "Remind me" with a place and a time is somewhere they go, so it texts an hour early (it texted at the time itself,
  // then an hour early for the same event a minute later).
  { text: "Remind me Oakwood Ice Den 5:45pm", expect: [{ type: "createEvent", title: any, localDateTime: nextTime("17:45"), remind: "early" }] },
  // A pasted list with a date that passed days ago leaves it off instead of saving it a year ahead (it was saved for
  // next year, and the reply showed no year).
  {
    text: `Hair cut ${longDate(date(-2))} at 1:30\n\nBook club ${longDate(date(4))} at 7pm`,
    expect: { actions: [{ type: "createEvent", title: "Book club", localDateTime: `${date(4)}T19:00`, appointment: any }], passed: [date(-2)] },
  },
  // Reflect 2026-12-12 (#747): "next <today's weekday>" is a week out (it was saved 9 days out), and a day of the month
  // with its weekday is that date (it was saved as the next such weekday).
  { text: `dentist next ${weekdayName(date(0)).toLowerCase()} at 3pm`, expect: [{ type: "createEvent", title: "Dentist", localDateTime: `${date(7)}T15:00`, appointment: any }] },
  {
    text: `haircut the ${Number(date(13).slice(8))}${ordinal(Number(date(13).slice(8)))}, a ${weekdayName(date(13))} at 2pm`,
    expect: [{ type: "createEvent", title: "Haircut", localDateTime: `${date(13)}T14:00`, appointment: any }],
  },
  // Reflect 2026-12-16 (#737): each item of a pasted list takes the date written before it. A run-on list put an item
  // given only a time on today's date, so its reminder went out today; a list with an email subject line kept a
  // "this week" in a title, with a line break.
  {
    text: `SWIM ${plainDate(date(3))} 9 AM ${plainDate(date(6))} 3 PM SWIM Kowalski 5 PM ${plainDate(date(8))} vet 11 AM`,
    expect: (actions: unknown) =>
      Array.isArray(actions) &&
      (actions as Made[]).some((action) => /kowalski/i.test(action.title ?? "") && action.localDateTime === `${date(6)}T17:00`) &&
      !(actions as Made[]).some((action) => action.localDateTime?.startsWith(date(0))),
  },
  { text: `${plainDate(date(7))} 6:30 Sam's birthday`, expect: [{ type: "createEvent", title: any, localDateTime: `${date(7)}T18:30`, appointment: any }] },
  {
    text: `=?UTF-8?B?UGxhbnMgZm9yIEphbnVhcnk=?=\n${plainDate(date(5))}. buy stamps\n\nCall aunt Rosa this week 1`,
    expect: (actions: unknown) =>
      Array.isArray(actions) &&
      (actions as Made[]).some((action) => /^call aunt rosa$/i.test(action.title ?? "")) &&
      !(actions as Made[]).some((action) => /\n|^week$/i.test(action.title ?? "")),
  },
  // A course number isn't a time: the exam is all day, not at 11:05 (reflect 2026-11-15's bare times, guarded).
  { text: "MAC 1105 exam fri", expect: [{ type: "createEvent", title: any, localDateTime: `${nextWeekday("Friday")}T23:59`, allDay: true }] },

  // Reflect 2026-11-12. "Delete" or "remove" never adds an event: with no match, nothing is saved and the reply lists
  // that day ("delete tuesday lara" added one).
  { text: "delete tuesday lara", expect: [{ type: "deleteEvent", eventId: null, title: "Lara", localDate: nextWeekday("Tuesday") }] },
  { text: "remove the haircut on friday", expect: [{ type: "deleteEvent", eventId: null, title: (title: unknown) => /^haircut$/i.test(String(title)), localDate: nextWeekday("Friday") }] },
  // Moving something not on the list adds it under its own name ("Move Nail appt" was saved).
  { text: "move nail appt to fri 3pm", expect: [{ type: "createEvent", title: "Nail appt", localDateTime: nextWeekly(["Friday"], "15:00"), appointment: any }] },
  // A date word comes out with its small word ("Outfit for" was saved).
  { text: "outfit for friday", expect: [{ type: "createEvent", title: "Outfit", localDateTime: `${nextWeekday("Friday")}T23:59`, allDay: true }] },
  // An address stays in the title.
  // Its day is 3 days out, never the sample dentist's (2 days out at 3 PM), which it would only repeat.
  { text: `dentist ${weekdayName(date(3)).toLowerCase()} 3pm at 120 Oak St`, expect: [{ type: "createEvent", title: (title: unknown) => /^dentist\b.*120 oak st$/i.test(String(title)), localDateTime: `${date(3)}T15:00`, appointment: any }] },

  // One time of a repeat off is skipped, not a to-do (Mr. Levine, 2026-11-23: "no ... Dec 3" became a to-do).
  { text: `no choir ${monthDay(date(11)).replace(/^(\w{3})\w*/, "$1").toLowerCase()}, it's closed`, expect: [{ type: "updateEvent", eventId: "choir", skip: date(11) }] },
  // Reflect 2026-12-12: naming one day of a repeat removes only that day, never the whole repeat (code turns it into a skip).
  { text: `remove the ${monthDay(date(11))} choir one`, expect: [{ type: "updateEvent", eventId: "choir", skip: date(11) }] },
  { text: "remove choir", expect: [{ type: "deleteEvent", eventId: "choir" }] },
  // Reflect 2026-12-16 (#755): "at a different time" in a schedule notice is a time, not a place, so it never ends the title.
  { text: "Changed schedule: Spanish 2 starts at a different time. 12:00pm tomorrow", expect: [{ type: "createEvent", title: (title: unknown) => /^spanish 2$/i.test(String(title)), localDateTime: `${date(1)}T12:00`, appointment: any }] },
  { text: "Schedule change: Art club meets at a new time. 3:30pm friday", expect: [{ type: "createEvent", title: (title: unknown) => /^art club( meets)?$/i.test(String(title)), localDateTime: `${nextWeekday("Friday")}T15:30`, appointment: any }] },
  // Reflect 2026-11-23: midnight on a day is the end of it, never 12:00 AM that morning (one was deleted unseen).
  { text: `${slash(date(20))} midnight HIS week 12 discussion post`, expect: [{ type: "createEvent", title: any, localDateTime: `${date(20)}T23:59`, allDay: any, appointment: any }] },
  // Each item goes on the date written before it (2 of 7 landed on the date after).
  {
    text: `${longDate(date(10))} haircut 9 AM vet 3 o'clock ${monthDay(date(12))} coffee Dana noon`,
    expect: [
      { type: "createEvent", title: any, localDateTime: `${date(10)}T09:00`, appointment: any },
      { type: "createEvent", title: any, localDateTime: `${date(10)}T15:00`, appointment: any },
      { type: "createEvent", title: any, localDateTime: `${date(12)}T12:00`, appointment: any },
    ],
  },
];
