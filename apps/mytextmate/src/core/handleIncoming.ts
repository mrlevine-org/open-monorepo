import type { Action, Remind, UserChanges } from "./actions";
import { DEFAULT_MAX_ITEMS, DEFAULT_SHOW_CLASS } from "./defaults";
import { buildDigest, eventsOnDay, moreDigest, type Pull } from "./digest";
import {
  allDayRemindNote,
  alreadySavedText,
  autoReminderNote,
  BLOCKED_GREETING_TEXT,
  BLOCKED_NAME_TEXT,
  doneText,
  formatTime,
  earlyEventNote,
  EMPTY_LIST_TEXT,
  eventLine,
  hiddenListText,
  hiddenText,
  howToText,
  notFoundText,
  passedText,
  keywordText,
  NO_WORDS_TEXT,
  opener,
  openerChangeText,
  savedGreeting,
  reminderNote,
  repeatDoneText,
  repeatSkippedText,
  repeatLine,
  UNSUPPORTED_REPEAT_NOTE,
  userChanges,
  alreadySetText,
  welcomeText,
  connectWelcomeText,
  setupWelcomeText,
  subscribeNote,
  MORE_WORD,
  askedText,
  classLabel,
  whichTodoText,
  NO_TODOS_TEXT,
  PAUSED_NOTE,
  PAUSED_TEXT,
  resumedText,
} from "./format";
import { keepTitles, mergeCopies } from "./copies";
import { matchHidden } from "./hiding";
import { nextOccurrence, withSkip } from "./repeats";
import {
  alreadyConnectedText,
  asksAboutConnect,
  asksForInvite,
  asksForSettings,
  type Connect,
  asksForAssignments,
  connectOf,
  connectOfYes,
  connectText,
  INVITE_WORD,
  codeOf,
  joinOf,
  LINK_MS,
  newToken,
  placeCodeOf,
  PRICE_STEP,
  RECENT_MS,
  REPEAT_MS,
  SETTINGS_WORD,
  settingsText,
  setupLink,
  statusText,
  tokenHash,
  type Unpaid,
} from "./connect";
import type { IncomingMessage } from "./input";
import { isStopTypo, keywordOf, pauseWordOf, STOP_TYPO_TEXT } from "./keywords";
import { pointAtNumbers, readNumbers } from "./numbers";
import type { Interpretation, Interpreter, KnownEvent } from "./interpreter";
import type { Output } from "./output";
import { isAutoReply, isReaction } from "./reactions";
import { autoRemindAt, movedRemindAt } from "./reminders";
import { sendText } from "./send";
import * as store from "./store";
import { digestOn, localDate, nextSendAt } from "./schedule";
import { formatDayForUser, formatForUser, laterYear, localToUtc, toLocal } from "./time";
import { featuresUsed, MORE_EACH_DAY_TIP } from "./tips";
import { isBlocked } from "./blocked";
import { asListTime, saveHiding, saveSettings } from "./preferences";

// A text this long after the last one is read on its own, not as a follow-up.
const FOLLOW_UP_MS = 10 * 60_000;
// A correction or take-back names itself, so it follows up on the last text even this much later (#748: a correction
// 17 hours later, with the daily list between, became an item named "Correction").
const CORRECTION_MS = 24 * 3_600_000;
const CORRECTION = /^(correction|correct|sorry|oops|i meant|actually)\b/i;
// How far ahead the AI sees pulled events like Canvas items (decided 2026-10-28).
const AI_PULLED_DAYS = 30;
// A done for something no longer saved is a win only if MyTextMate named it to them this recently (#598).
const DONE_NAMED_DAYS = 14;
// Words that don't name an item when a new item's title is compared with Canvas items past 30 days (#596).
const CHANGE_SMALL_WORDS = new Set(["the", "and", "for", "remind", "about", "move", "add", "set", "put", "due", "that", "this", "with"]);
// What "completed to do" or "to do list done" calls an item when it names none (#598, #601).
const TODO_WORDS = /^(my |the )?(to[\s-]?dos?|tasks?)( list)?$/i;
// A text this soon after an app's invite link is the same app's follow-up, so it gets no reply either (#738).
const INVITE_FOLLOW_UP_MS = 60_000;
// Most replies one user gets in an hour, so an auto-responder can't keep a loop going.
const REPLY_CAP = 20;
const REPLY_CAP_MS = 60 * 60_000;

// The AI didn't answer, so the text wasn't handled: it stays pending, and pending.ts tries it again.
export class AiDown extends Error {}

// The core loop: who sent it -> what it means -> do each action -> one reply.
// An integration uses the same name for its input and output, so the reply goes back the way it came.
// `connects` are the inputs a user can connect by texting their word (see connect.ts), and `pulls` bring their items
// back after "show ENC1101". `settingsUrl` makes the settings page's link from its token (see settings.ts), and
// `invite` makes the two texts "invite" gets: a note, then the text to forward with the user's own link (see invite.ts).
export async function handleIncoming(
  message: IncomingMessage,
  {
    db,
    interpreter,
    output,
    connects = [],
    pulls = [],
    settingsUrl,
    invite,
    joinWord,
    unpaid,
    retry,
  }: {
    db: D1Database;
    interpreter: Interpreter;
    output: Output;
    connects?: Connect[];
    pulls?: Pull[];
    settingsUrl?: (token: string) => string;
    invite?: (userId: string) => Promise<[string, string]>;
    joinWord?: (code: string) => Promise<{ word: string; place?: string } | undefined>;
    unpaid?: Unpaid | null;
    retry?: { textId: string; at: Date; isNew: boolean };
  },
): Promise<void> {
  // A queue can hand the same text over twice: the second is dropped.
  if (!retry && message.messageId && (await store.hasText(db, message.messageId))) return;
  // When the Worker got the text, which starts its part of the user's wait. A later try reads the text as of then, so
  // "tomorrow" means what it meant when they sent it.
  const now = retry?.at ?? new Date();
  const found = await store.findOrCreateUser(db, message.input, message.from);
  const user = found.user;
  const isNew = retry?.isNew ?? found.isNew;
  // Saved the moment it arrives, so the park's bird flies then (Mr. Levine, 2026-11-13), and filled in with what was
  // done once it's handled (saveAndReply). Until then it's pending (see pending.ts), so one whose handling stopped
  // early is tried again, and nobody's text goes unanswered (Mr. Levine, 2026-11-14).
  const textId =
    retry?.textId ??
    (await store.logMessage(db, {
      userId: user.id,
      direction: "in",
      kind: "text",
      channel: message.input,
      body: message.body,
      receivedAt: message.receivedAt,
      messageId: message.messageId,
      segments: message.segments,
      createdAt: now,
    }));
  if (!retry) await store.addPendingText(db, { id: textId, address: message.from, isNew, at: now });
  await store.startNumberOver(db, message.input, message.from);

  // An invite code ("K7Q2", from an invite page) does what `joinWord` says: "canvas" with the inviter's school picked
  // for an inviter whose Canvas works, else "start", and someone new remembers who invited them (referral slice 1). A bare code counts
  // only as a new number's first text, since codes can spell ordinary words ("SURE"), and STOP, START and HELP always
  // win. "<SCHOOL> K7Q2" and "START K7Q2" work too. Their own code doesn't count.
  let join: { word: string; code: string; place?: string } | undefined = joinOf(message.body, connects);
  const bare = !join && isNew && joinWord && !keywordOf(message.body) ? codeOf(message.body) : undefined;
  if (bare) {
    const joined = await joinWord!(bare);
    if (joined) join = { ...joined, code: bare };
  }
  // Their welcome says a friend invited them (referral slice 2).
  let invited = false;
  if (join && isNew) {
    const inviter = await store.inviterOf(db, join.code);
    if (inviter && inviter !== user.id) {
      await store.setInvitedBy(db, user.id, inviter);
      invited = true;
    }
  }
  const owes = !!unpaid && (await unpaid.is(user));
  const silent = owes || !!user.pausedAt; // no list or reminder is coming, so no reply says one is
  // Someone who'd pay gets the welcome that links to setup, unless their school does. Everyone else's
  // first reply is the Canvas welcome with the person's own link, whatever they texted first (Mr. Levine,
  // 2026-11-19: "this should be the welcome for everyone"); an invite code from a working-Canvas inviter picks their school.
  // Without a Canvas input (some tests), the welcome that asks for CANVAS.
  const welcome = async () => {
    if (owes && !unpaid.isFree(join?.place)) return setupWelcomeText(await setupLink(db, unpaid, user.id, now));
    const canvas = connects.find((each) => each.word === "canvas");
    if (!canvas) return welcomeText(user.sendTime, invited);
    const token = newToken();
    await store.createLink(db, token, { userId: user.id, purpose: canvas.word, expiresAt: new Date(now.getTime() + LINK_MS) });
    if (join?.place) await store.setLinkDomain(db, token, join.place, null);
    return connectWelcomeText(user.sendTime, invited, canvas.label, canvas.url(token));
  };
  // A first text that needs an answer gets the welcome as its own text first, then the answer as another (Mr. Levine,
  // 2026-11-19); the answer is the reply its wait is timed by.
  const sendWelcome = async () => {
    await sendText(db, { output, address: message.from }, { userId: user.id, kind: "reply", body: await welcome() });
  };
  // How they'd get what they just asked for, ending at the price (#1368).
  const subscribe = async () => subscribeNote(await setupLink(db, unpaid!, user.id, now, PRICE_STEP));
  const said = join?.word ?? message.body;

  // STOP, START and HELP skip the AI: carriers require a fixed answer.
  const keyword = keywordOf(said);
  if (keyword) {
    if (keyword === "stop") await store.setOptedOut(db, user.id, true);
    if (keyword === "start") {
      await store.setOptedOut(db, user.id, false);
      await store.setPaused(db, user.id, null); // its reply says their list is back on
      await store.setNextSendAt(db, user.id, nextSendAt(user, now)); // so a digest missed while opted out isn't sent right away
    }
    // The website's sign-up button texts START, so it also brings back anyone who texted STOP (Mr. Levine, 2026-11-05):
    // someone new gets the welcome, not "Welcome back", with the disclosures an opt-in confirmation needs (CTIA).
    // HELP tells someone whose Canvas works that it's connected, and anyone else to reply CANVAS (reflect Nov 19 slice 8).
    const canvasWorks =
      keyword === "help" &&
      (await Promise.all(connects.map((connect) => store.findConnection(db, user.id, connect.word)))).some(
        (connection) => !!connection && !connection.brokenAt,
      );
    const reply =
      keyword === "start" && (isNew || owes)
        ? await welcome()
        : keywordText(keyword, user.sendTime, canvasWorks);
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: keyword }, reply);
    return;
  }

  // PAUSE stops the daily list and reminders until RESUME, without the AI (Mr. Levine, 2026-12-30, #1385; lists alone
  // from 2026-12-16, #527, after 2 people asked to pause and kept getting them). RESUME starts at the next list time, so
  // a list missed while paused isn't sent right away.
  const pauseWord = pauseWordOf(said);
  if (pauseWord) {
    let reply = PAUSED_TEXT;
    if (pauseWord === "pause") await store.setPaused(db, user.id, now);
    else {
      const next = nextSendAt(user, now);
      await store.setPaused(db, user.id, null);
      await store.setNextSendAt(db, user.id, next);
      reply = owes ? `Resumed. ${await subscribe()}` : resumedText(next, user.timeZone, now);
    }
    if (isNew) await sendWelcome();
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: pauseWord }, reply);
    return;
  }

  // A phone's automatic reply ("I'm driving with Focus turned on") is saved with no AI and no reply.
  // So is the app's follow-up within a minute of its invite link ("ok this is cute", 5 phones, #738).
  if (isAutoReply(message.body) || (await store.sentInviteLinkSince(db, user.id, new Date(now.getTime() - INVITE_FOLLOW_UP_MS)))) {
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: "autoReply" });
    return;
  }

  // A number that auto-replies to every text would answer each of our replies forever, so past 20 replies an hour (the
  // busiest real hour had 7) its texts are saved with no reply and no AI (decided 2026-11-04).
  if ((await store.countReplies(db, user.id, new Date(now.getTime() - REPLY_CAP_MS))) >= REPLY_CAP) {
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: "replyCap" });
    return;
  }

  // A one-word text one letter from STOP ("SYOP") asks whether they meant it, without the AI, and changes nothing.
  if (isStopTypo(said)) {
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: "stopTypo" }, STOP_TYPO_TEXT);
    return;
  }

  // "settings" gets a one-time link to the settings page, without the AI.
  if (settingsUrl && asksForSettings(message.body)) {
    const token = newToken();
    await store.createLink(db, token, { userId: user.id, purpose: SETTINGS_WORD, expiresAt: new Date(now.getTime() + LINK_MS) });
    const text = settingsText(settingsUrl(token));
    if (isNew) await sendWelcome();
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: SETTINGS_WORD }, text);
    // Someone who asks for the page knows it, so its tip never shows (settings page slice 4).
    if (!user.featuresUsed.includes("settings")) await store.addFeatures(db, user.id, "featuresUsed", ["settings"]);
    return;
  }

  // "invite" gets a note, then a text to forward with the user's own link, without the AI.
  if (invite && asksForInvite(message.body)) {
    const [note, forward] = await invite(user.id);
    if (isNew) await sendWelcome();
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: INVITE_WORD }, note);
    await sendText(db, { output, address: message.from }, { userId: user.id, kind: "reply", body: forward });
    // Someone who has invited knows how, so the invite tip never shows (referral slice 3).
    if (!user.featuresUsed.includes("invite")) await store.addFeatures(db, user.id, "featuresUsed", ["invite"]);
    return;
  }

  // MORE gets only what the last list left off, without the AI (Mr. Levine, 2026-11-20), in any case, with a "." "!" or
  // "?" after it.
  // Someone who wants more is who a bigger list would help, so it ends, once ever, with how to get more each day: shared with the settings tip, and never
  // for someone who has used settings (it ended a "what's coming up" after a capped list, reflect 2026-11-15).
  const asWordMore = (body: string) => body.trim().toLowerCase().replace(/[.!?]+$/, "") === MORE_WORD;
  if (asWordMore(said)) {
    if (isNew) await sendWelcome();
    if (owes) {
      await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: MORE_WORD }, isNew ? undefined : await subscribe());
      return;
    }
    const more = await moreDigest(db, user, now);
    await store.setListIds(db, user.id, more.listIds);
    const known = [...user.featuresUsed, ...user.tipsShown];
    let reply = more.body;
    if (more.left && !known.includes("settings")) {
      await store.addFeatures(db, user.id, "tipsShown", ["settings"]);
      await store.setLastTipAt(db, user.id, now);
      reply = `${reply}\n\n${MORE_EACH_DAY_TIP}`;
    }
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: MORE_WORD }, reply);
    return;
  }

  // An input's word ("canvas") gets a one-time link to connect it, also without the AI. So does a yes right after an
  // invite that asks for the word.
  // And a short ask for Canvas assignments from someone without working Canvas (reflect Nov 19 slice 2).
  const canvas = connects.find((connect) => connect.word === "canvas");
  const assignmentsAsk = !!canvas && asksForAssignments(message.body);
  const canvasNow = assignmentsAsk && !isNew ? await store.findConnection(db, user.id, canvas.word) : null;
  const wantsCanvas = assignmentsAsk && !(canvasNow && !canvasNow.brokenAt);
  const asked =
    connectOf(said, connects) ??
    (isNew ? undefined : connectOfYes(message.body, await store.lastInviteBody(db, user.id, textId), connects)) ??
    (wantsCanvas ? { connect: canvas } : undefined);
  if (asked) {
    const { connect } = asked;
    const place = asked.place ?? (isNew ? join?.place : undefined); // an invite code picks the inviter's school
    if (isNew && owes && !unpaid.isFree(place)) {
      await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: `connect:${connect.word}` }, await welcome());
      return;
    }
    // Already connected and working: a link would only send them through it again, unless they ask twice within the
    // hour, to switch to a different account.
    const connection = isNew ? null : await store.findConnection(db, user.id, connect.word);
    const askedBefore = connection && !connection.brokenAt ? await store.lastTextAt(db, user.id, `connected:${connect.word}`) : null;
    if (connection && !connection.brokenAt && !(askedBefore && now.getTime() - askedBefore.getTime() < RECENT_MS)) {
      await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: `connected:${connect.word}` }, alreadyConnectedText(connect));
      return;
    }
    const token = newToken();
    await store.createLink(db, token, { userId: user.id, purpose: connect.word, expiresAt: new Date(now.getTime() + LINK_MS) });
    // A repeat ask within 2 minutes of a link gets nothing: the link they just got still works (Mr. Levine, 2026-11-20,
    // after 3 links in one second). Checked after making ours, so of several asks at once only the first is sent.
    if (!isNew) {
      const first = await store.firstLinkSince(db, user.id, connect.word, new Date(now.getTime() - REPEAT_MS), LINK_MS);
      if (first && first !== (await tokenHash(token))) {
        await store.deleteLink(db, token);
        await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: `repeat:${connect.word}` });
        return;
      }
    }
    if (place) await store.setLinkDomain(db, token, place, null);
    // A first text of a school's keyword, or a typo that can only mean it, is how they started, kept for the
    // park (2026-11-17; typos 2026-11-20).
    const keyword = isNew && asked.place ? placeCodeOf(connect, asked.place) : undefined;
    if (keyword) await store.setSource(db, user.id, keyword);
    const reply = isNew ? connectWelcomeText(user.sendTime, invited, connect.label, connect.url(token)) : connectText(connect, token);
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: `connect:${connect.word}` }, reply);
    return;
  }

  // A reaction ("Loved ...") is saved as feedback, with no reply.
  if (isReaction(message.body)) {
    await store.createFeedback(db, user.id, message.body);
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: "createFeedback" });
    return;
  }

  // A text with no words is almost always a picture, which the AI can't read yet. Silence would leave them guessing.
  if (!message.body.trim()) {
    if (isNew) await sendWelcome();
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: "noWords" }, NO_WORDS_TEXT);
    return;
  }

  // Every saved event (past ones are deleted as they pass, apart from a few minutes' lag), plus open to-dos. Pulled
  // Canvas items only for the next 30 days, so a whole term doesn't slow every text down.
  const events = [
    ...(await store.listEvents(db, user.id, new Date(0), undefined, { pulledUntil: new Date(now.getTime() + AI_PULLED_DAYS * 86_400_000), limit: 300 })),
    ...(await store.listTodos(db, user.id)),
  ];
  const toKnown = (event: store.StoredEvent): KnownEvent => ({
    id: event.id,
    title: event.title,
    localDateTime: event.dateTime ? toLocal(new Date(event.dateTime), user.timeZone).toISOString().slice(0, 16) : null,
    done: event.done,
    ...(event.repeat && { repeat: event.repeat }),
    ...(event.allDay && { allDay: true as const }),
  });
  const known: KnownEvent[] = events.map(toKnown);

  // A text this soon after the last one may follow up on it ("6am" after a reply that said 6:00 PM).
  const followUpMs = CORRECTION.test(message.body.trim()) ? CORRECTION_MS : FOLLOW_UP_MS;
  const last = await store.findLastMessage(db, user.id, new Date(now.getTime() - followUpMs));
  const previous = last ? { text: last.body, reply: last.reply } : undefined;
  // Our last text since, when it isn't that reply, like their list or a reminder: "delete this reminder" means its
  // item (#748).
  const lastOut = await store.lastOutBodySince(db, user.id, new Date(now.getTime() - FOLLOW_UP_MS));
  const lastSent = lastOut && lastOut !== previous?.reply ? lastOut : undefined;

  const errors: string[] = [];
  const lines: string[] = [];
  const after = { pull: false }; // set by an action that needs a pull once the reply is out
  let interpretation: Interpretation = { actions: [] };
  // "done 3" means item 3 of their last list: the AI sees its title instead (see numbers.ts).
  // A text that's only a time ("7am"), right after a text that offers a list time ('Want a different time? Text "send
  // my list at 7am"'), sets the list time: it became an event named "7am", with a reminder at 6 AM (reflect 2026-11-23).
  // The AI also gets this from the last reply; here it covers our texts that aren't replies, like that notice.
  const body = asListTime(message.body, lastOut);
  const numbered = readNumbers(body, user.listIds, new Map(events.map((event) => [event.id, event.title])));
  const aiStart = Date.now();
  try {
    interpretation = await interpreter.interpret(numbered.text, { localNow: toLocal(now, user.timeZone), events: known, previous, lastSent });
  } catch (error) {
    // The AI is down or too slow: the text stays pending, free for the next minute's try, and the person never has
    // to resend it.
    await store.releasePendingText(db, textId);
    throw new AiDown(describe(error));
  }
  const aiMs = Date.now() - aiStart;
  // From here on changes are made, so this text is never run a second time.
  if (interpretation.actions.length) await store.markApplying(db, textId);
  const pulled = new Set(events.filter((event) => event.externalId).map((event) => event.id));
  interpretation.actions = keepTitles(
    mergeCopies(pointAtNumbers(interpretation.actions, numbered.ids), known.filter((event) => !pulled.has(event.id))),
    known,
    message.body,
  );

  // A question by name that found nothing (#590), or a done that matched nothing saved (#595), gets a second look at
  // their Canvas items past the AI's 30 days ("when is my bio final?", "done with the research paper" two months out),
  // the soonest 300: only then, so other texts stay fast (Mr. Levine, 2026-12-13). If it fails or finds nothing, the
  // reply is what it would have been.
  // A near miss counts too (#597): "when is my bio exam" found a bio quiz next week, but the final two months out is
  // what they meant. It is one when a word of the title (3 letters or more, as part of a word) is in none of what it found.
  const nearMiss = (action: Action) => {
    if (action.type !== "readEvents" || action.title === undefined || !action.eventIds?.length) return false;
    const found = action.eventIds.map((id) => events.find((event) => event.id === id)?.title.toLowerCase() ?? "").join(" ");
    return (action.title.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((word) => !CHANGE_SMALL_WORDS.has(word)).some((word) => !found.includes(word));
  };
  const missedRead = interpretation.actions.find((action) => action.type === "readEvents" && action.title !== undefined && (action.eventIds?.length === 0 || nearMiss(action)));
  const missedDone = interpretation.actions.findIndex((action) => action.type === "updateEvent" && action.eventId === null && !TODO_WORDS.test(action.title));
  // A delete that matched nothing saved, or a new item named like one past 30 days ("remind me about my bio final" or
  // "move my bio final to 4pm" added a new one, #596), is a change to that item.
  const missedDelete = interpretation.actions.findIndex((action) => action.type === "deleteEvent" && action.eventId === null);
  const maybeChange = interpretation.actions.some((action) => action.type === "createEvent" && !action.repeat);
  if (missedRead?.type === "readEvents" || missedDone >= 0 || missedDelete >= 0 || maybeChange) {
    const later = (await store.listEvents(db, user.id, new Date(now.getTime() + AI_PULLED_DAYS * 86_400_000), undefined, { limit: 300 })).filter((event) => event.externalId);
    // Each with its class's code and name, so "bio final" can find "Final Exam (BSC1010, General Biology I)".
    const { courses } = later.length ? await store.listCourses(db, user.id) : { courses: [] };
    const named = (event: store.StoredEvent) => {
      const course = courses.find((each) => classLabel(each) === event.course);
      return `${event.title} ${event.course ?? ""} ${course?.name ?? ""}`.toLowerCase();
    };
    // A new item is a change only when each word of its title is in a later item's title or class (a word of 3 letters
    // or more, as part of a word: "bio" is in "biology"), so a texted to-do never costs a second look.
    const changed = new Set(
      interpretation.actions.flatMap((action, index) => {
        if (action.type !== "createEvent" || action.repeat) return [];
        const words = action.title.toLowerCase().match(/[a-z0-9]{3,}/g)?.filter((word) => !CHANGE_SMALL_WORDS.has(word)) ?? [];
        return words.length && later.some((event) => words.every((word) => named(event).includes(word))) ? [index] : [];
      }),
    );
    if (later.length && (missedRead?.type === "readEvents" || missedDone >= 0 || missedDelete >= 0 || changed.size)) {
      try {
        const withClass = (event: store.StoredEvent) => {
          const course = courses.find((each) => classLabel(each) === event.course);
          const known = toKnown(event);
          return course ? { ...known, title: `${event.title} (${event.course}, ${course.name})` } : event.course ? { ...known, title: `${event.title} (${event.course})` } : known;
        };
        const second = await interpreter.interpret(numbered.text, { localNow: toLocal(now, user.timeZone), events: later.map(withClass), previous, lastSent });
        const isLater = (id: string | null | undefined) => later.some((event) => event.id === id);
        if (missedRead?.type === "readEvents") {
          const found = second.actions.find((action) => action.type === "readEvents" && action.eventIds?.length);
          // A near miss keeps what it found and adds what's later.
          missedRead.eventIds = [...(missedRead.eventIds ?? []), ...(found?.type === "readEvents" ? found.eventIds!.filter(isLater) : [])];
        }
        if (missedDone >= 0) {
          const found = second.actions.find((action) => action.type === "updateEvent" && action.done === true && isLater(action.eventId));
          if (found?.type === "updateEvent" && found.eventId) interpretation.actions[missedDone] = { type: "updateEvent", eventId: found.eventId, done: true };
        }
        for (const index of [...(missedDelete >= 0 ? [missedDelete] : []), ...changed]) {
          const found = second.actions.find((action) => (action.type === "updateEvent" || action.type === "deleteEvent") && isLater(action.eventId) && !("skip" in action));
          if (found) interpretation.actions[index] = found;
        }
        const used = new Set(interpretation.actions.flatMap((action) => (action.type === "readEvents" ? (action.eventIds ?? []) : "eventId" in action && action.eventId ? [action.eventId] : [])));
        events.push(...later.filter((event) => used.has(event.id) && !events.some((each) => each.id === event.id)));
      } catch (error) {
        errors.push(`second look: ${describe(error)}`);
      }
    }
  }

  // One failed action shouldn't stop the others, so each gets its own try.
  for (const action of interpretation.actions) {
    try {
      if (owes && action.type === "readEvents" && !action.hidden) continue; // no list until they subscribe, only how to
      lines.push(await apply(action, { db, user, events, input: message.input, now, connectWords: connects.map((each) => each.word), after, silent }));
    } catch (error) {
      errors.push(`${action.type}: ${describe(error)}`);
      lines.push(`Sorry, something went wrong with one request (${action.type}). Try that part again.`);
    }
  }
  // A timing note ("That's before your 8:00 AM list, ..." or "I'll text you at 4:00 PM.") goes on its own line, and shows
  // once, on the last line that has it.
  for (let i = 0; i < lines.length - 1; i++) {
    const note = lines[i].match(/\n(That's before your|I'll text you at) [^\n]*$/)?.[0];
    if (note && lines.slice(i + 1).some((line) => line.endsWith(note))) lines[i] = lines[i].slice(0, -note.length);
  }
  // Events the text only repeated: saying so beats "Sorry, I didn't get that" (2026-10-27).
  const alreadySaved = (interpretation.alreadySaved ?? []).map((id) => events.find((event) => event.id === id)!.title);
  if (alreadySaved.length) lines.push(alreadySavedText(alreadySaved));
  // Dates that passed in the last 2 months were left off, and the reply says so (reflect 2026-11-15).
  const passed = interpretation.passed ?? [];
  if (passed.length) lines.push(passedText(passed, user.timeZone));
  // What they add or change is saved, and the reply says how to get it (#1368, #1385). A first text's welcome has the price.
  if (silent && !isNew && !errors.length && interpretation.actions.some((action) => changesTexts(action) || (owes && action.type === "readEvents" && !action.hidden))) {
    const last = lines.pop();
    lines.push(`${last ? `${last}${/[.!?]$/.test(last) ? "" : "."} ` : ""}${owes ? await subscribe() : PAUSED_NOTE}`);
  }

  // A question about connecting ("did it connect") gets the connection's status, not silence (decided 2026-11-04).
  if (!lines.length && !errors.length && !isNew) {
    for (const connect of connects) {
      const linkAt = await store.latestLinkAt(db, user.id, connect.word);
      const recentLink = !!linkAt && now.getTime() - linkAt.getTime() < RECENT_MS;
      if (!asksAboutConnect(message.body, connect, recentLink)) continue;
      const connection = await store.findConnection(db, user.id, connect.word);
      const reply = statusText(connect, !!connection && !connection.brokenAt, recentLink);
      await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: `status:${connect.word}`, aiMs }, reply);
      return;
    }
  }

  // A question about using MyTextMate gets the how-to reply, not "Sorry" or silence (reflect 2026-11-06).
  if (interpretation.howTo && !lines.length && !errors.length) {
    const connections = await Promise.all(connects.map((connect) => store.findConnection(db, user.id, connect.word)));
    const howTo = howToText(connections.some((connection) => !!connection));
    if (isNew) await sendWelcome();
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: "howTo", aiMs }, howTo);
    return;
  }

  // Chit-chat ("ok", "thanks") gets no reply, except a first text, which gets the welcome.
  if (interpretation.chitChat && !lines.length && !errors.length && !isNew) {
    await saveAndReply({ db, output, message, userId: user.id, textId }, { actions: "chitChat", aiMs });
    return;
  }

  const answer = lines.length
    ? lines.join("\n")
    : errors.length
      ? "Sorry, something went wrong on my end. Try again in a minute."
      : 'Sorry, I didn\'t get that. Try something like "dentist tues 3pm".';
  // A first text gets the welcome first, as its own text. A plain "hi" gets just the welcome, not "Sorry, I didn't get that".
  const answered = lines.length || errors.length;
  if (isNew && answered) await sendWelcome();
  const reply = !isNew || answered ? answer : await welcome();
  await saveAndReply(
    { db, output, message, userId: user.id, textId },
    {
      actions: [
        ...interpretation.actions.map((action) => (action.type === "createFeedback" && action.feature ? "createFeedback:feature" : action.type)),
        ...(alreadySaved.length ? ["alreadySaved"] : []),
        ...(passed.length ? ["passed"] : []),
      ].join(",") || "unsorted",
      error: errors.length ? errors.join("\n") : undefined,
      aiResponse: interpretation.aiResponse,
      aiMs,
    },
    reply,
  );

  // After the reply, so this can never hold it up: features used here no longer get a tip.
  const newlyUsed = featuresUsed(interpretation.actions).filter((feature) => !user.featuresUsed.includes(feature));
  if (newlyUsed.length) await store.addFeatures(db, user.id, "featuresUsed", newlyUsed);

  // Hidden groups go, and shown classes, groups or item types come back, with a pull after the reply so it isn't held up.
  if (after.pull) {
    for (const pull of pulls) await pull(db, user.id, new Date()).catch((error) => console.error(`Pull after "show" for ${user.id} failed: ${describe(error)}`));
  }
}

// Fills in what was done with the text (saved on arrival), then sends the reply (if any) and saves it too, linked to
// the text, so the user's thread reads in order. How the send went is saved on the reply.
async function saveAndReply(
  { db, output, message, userId, textId }: { db: D1Database; output: Output; message: IncomingMessage; userId: string; textId: string },
  text: { actions: string; error?: string; aiResponse?: string; aiMs?: number },
  reply?: string,
) {
  await store.finishText(db, textId, text);
  if (reply !== undefined) await sendText(db, { output, address: message.from }, { userId, kind: "reply", body: reply, replyTo: textId });
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Whether it changes what a coming list or reminder says, or when.
function changesTexts(action: Action): boolean {
  if (action.type === "updateEvent") return !("done" in action && action.done !== undefined);
  return action.type === "createEvent" || action.type === "updateUser";
}

// Does one action and returns its line of the reply. Someone `silent` isn't told when a text will come, since none will.
async function apply(
  action: Action,
  {
    db,
    user,
    events,
    input,
    now,
    connectWords,
    after,
    silent,
  }: { db: D1Database; user: store.User; events: store.StoredEvent[]; input: string; now: Date; connectWords: string[]; after: { pull: boolean }; silent: boolean },
): Promise<string> {
  const titleOf = (eventId: string) => events.find((event) => event.id === eventId)?.title ?? "event";

  switch (action.type) {
    case "createEvent": {
      let dateTime = action.localDateTime ? localToUtc(action.localDateTime, user.timeZone) : null;
      // A repeat's first time is always ahead, so it starts right away.
      if (action.repeat && dateTime && dateTime <= now) dateTime = nextOccurrence(action.repeat, dateTime, user.timeZone, now);
      // A reminder only makes sense for a time still ahead; a habit always has one. Without "remind me", a one-time
      // event gets one an hour early if the next digest is too late. An all-day event's reminder is that day's digest.
      const allDay = action.allDay === true;
      // A time they named counts on an all-day item too ("remind me later tonight" texts at 8 PM, reflect Nov 19 slice 7).
      const named = typeof action.remind === "object";
      const asked = !dateTime || (allDay && !named) ? null : action.remind ? askedRemindAt(action.remind, dateTime, now, user.timeZone) : action.repeat === "daily" && dateTime > now ? dateTime : null;
      const auto = !action.remind && !action.repeat && !allDay && dateTime ? autoRemindAt(dateTime, user, now) : null;
      await store.createEvent(db, user.id, { title: action.title, dateTime, remindAt: asked ?? auto, repeat: action.repeat ?? null, input, allDay, appointment: action.appointment });
      if (action.repeat && dateTime) {
        const line = `Added: ${repeatLine(action.title, action.repeat, dateTime, user.timeZone, allDay)}`;
        if (silent) return line;
        if (action.repeat === "daily") return `${line}. I'll text you then.`;
        const first = `First one: ${(allDay ? formatDayForUser : formatForUser)(dateTime, user.timeZone, laterYear(dateTime, now, user.timeZone))}.`;
        // An all-day repeat's reminder is that day's digest, as for a one-time all-day event.
        if (allDay && action.remind) return `${line}. ${first} ${allDayRemindNote(user.sendTime, localDate(dateTime, user.timeZone) === localDate(now, user.timeZone))}`;
        // A repeat before that day's list gets the same choice as a one-time event (reflect 2026-11-12, after a 4:30 AM
        // workout was set with an 8 AM list).
        if (!asked) {
          const digest = !allDay && digestOn(dateTime, user);
          return digest && dateTime < digest ? `${line}. ${first}\n${earlyEventNote(action.title, dateTime, user.sendTime, user.timeZone)}` : `${line}. ${first}`;
        }
        return `${line}. ${first} I'll text you ${asked < dateTime ? "an hour before " : ""}each time.`;
      }
      const added = `Added: ${eventLine({ id: "", title: action.title, dateTime: dateTime?.toISOString() ?? null, remindAt: null, done: false, repeat: null, allDay }, user.timeZone, now)}`;
      if (action.unsupportedRepeat) return `${added}. ${UNSUPPORTED_REPEAT_NOTE}`;
      if (silent) return added;
      if (allDay && action.remind && !named && dateTime) return `${added}. ${allDayRemindNote(user.sendTime, localDate(dateTime, user.timeZone) === localDate(now, user.timeZone))}`;
      if (asked && dateTime) return `${added}. ${reminderNote(asked, dateTime, user.timeZone)}`;
      if (action.remind) return `${added} (that time has passed, so no reminder)`;
      const note = dateTime && timingNote(action.title, dateTime, auto, user, now);
      return note ? `${added}\n${note}` : added;
    }
    case "readEvents": {
      if (action.hidden) return hiddenListText(user.muted, await store.listCourses(db, user.id), await store.listHiddenEvents(db, user.id, now), user.timeZone);
      // Nothing saved and no working Canvas: say how to fill the list, not "All clear" (reflect 2026-11-16).
      if (await store.hasNothingToList(db, user.id)) return EMPTY_LIST_TEXT;
      // A question about saved items by name: each one it could be, soonest first, to-dos last (#524).
      if (action.title !== undefined && action.eventIds) {
        const asked = events.filter((event) => action.eventIds!.includes(event.id)).sort((a, b) => (a.dateTime ?? "~").localeCompare(b.dateTime ?? "~"));
        await store.setListIds(db, user.id, asked.map((event) => event.id));
        return askedText(asked, action.title, user.timeZone, now);
      }
      // The list's numbering is saved, so "done 3" means its third item (see numbers.ts).
      const digest = await buildDigest(db, user, now, { days: action.days, date: action.date, from: action.from, through: action.through });
      await store.setListIds(db, user.id, digest.listIds);
      return digest.body; // how to get more each day now ends a MORE reply instead (2026-11-20)
    }
    case "updateEvent": {
      if (action.eventId === null) {
        // "Completed to do" names no item: their one to-do is done; with several, the reply asks which (Mr. Levine,
        // 2026-12-13, #598, after one got "Nice, To do done!" and the to-do stayed).
        if (TODO_WORDS.test(action.title)) {
          const todos = events.filter((event) => !event.dateTime && !event.done);
          if (todos.length === 1) {
            await store.deleteEvent(db, user.id, todos[0].id);
            return doneText(todos[0].title);
          }
          if (!todos.length) return NO_TODOS_TEXT;
          await store.setListIds(db, user.id, todos.map((event) => event.id));
          return whichTodoText(todos.map((event) => event.title));
        }
        // Past items are deleted as they pass, so a win for one only if a list or reply named it lately; any other
        // name gets "Nothing called gym is on your list." instead of a win for nothing (#598).
        if (await store.sentNaming(db, user.id, action.title, new Date(now.getTime() - DONE_NAMED_DAYS * 86_400_000))) return doneText(action.title);
        return notFoundText(action.title, undefined, user.timeZone, now);
      }
      // One time of a repeat is off: that day is skipped, and the repeat moves past it if it was next (Mr. Levine,
      // 2026-11-23, after "no game night Dec 3" became a to-do).
      if ("skip" in action) {
        const skipped = events.find((event) => event.id === action.eventId)!;
        const repeat = withSkip(skipped.repeat!, action.skip, localDate(now, user.timeZone));
        const was = new Date(skipped.dateTime!);
        const next = localDate(was, user.timeZone) === action.skip ? nextOccurrence(repeat, was, user.timeZone, was) : was;
        await store.setRepeat(db, user.id, skipped.id, repeat);
        if (next !== was) await store.rollRepeat(db, skipped.id, next, skipped.remindAt ? was.getTime() - Date.parse(skipped.remindAt) : null);
        return repeatSkippedText(skipped.title, action.skip, next, user.timeZone, now, !!skipped.allDay);
      }
      const dateTime = action.localDateTime ? localToUtc(action.localDateTime, user.timeZone) : undefined;
      const updated = events.find((event) => event.id === action.eventId)!;
      // A repeat is only done for this time: if today's hasn't come yet it's skipped, and it comes back at its next time.
      // One whose next time is a later day was already done (it moved on when it passed), so only the win is left.
      if (updated.repeat && action.done === true && updated.dateTime) {
        const today = localDate(now, user.timeZone);
        let next = new Date(updated.dateTime);
        while (localDate(next, user.timeZone) <= today) next = nextOccurrence(updated.repeat, next, user.timeZone, next);
        const remindBeforeMs = updated.remindAt ? Date.parse(updated.dateTime) - Date.parse(updated.remindAt) : null;
        if (next.toISOString() !== updated.dateTime) {
          await store.rollRepeat(db, updated.id, next, remindBeforeMs);
          // A weekly or monthly one done before its time is a deadline met; a daily habit isn't a deadline.
          if (updated.repeat !== "daily" && Date.parse(updated.dateTime) > now.getTime()) await store.countDeadlineMet(db, now);
        }
        return repeatDoneText(updated.title, updated.repeat, next, user.timeZone, now, !!updated.allDay);
      }
      // Done means gone: a one-time event or to-do is deleted, with a win instead of a plain "Deleted".
      if (action.done === true) {
        await store.deleteEvent(db, user.id, updated.id);
        // A texted dated item done before its time is a deadline met; a Canvas one is counted when its time passes.
        if (!updated.externalId && updated.dateTime && Date.parse(updated.dateTime) > now.getTime()) await store.countDeadlineMet(db, now);
        return doneText(updated.title);
      }
      // "Remind me about X" sets a reminder at the event's time, and one the user asked for, not sent yet, moves with its event.
      // One moved into the past is skipped by the reminder sender, so it never goes out late.
      // Any other moved event gets a fresh automatic reminder, or loses its old one if the next digest now shows it first.
      const eventTime = dateTime ?? (updated.dateTime ? new Date(updated.dateTime) : undefined);
      // An all-day event has no reminder of its own: that day's digest is it.
      const allDay = action.allDay ?? !!updated.allDay;
      if (allDay) {
        // A time they named works on an all-day item too ("remind me later tonight": 8 PM, reflect Nov 19 slice 7).
        const namedAt = typeof action.remind === "object" && eventTime ? askedRemindAt(action.remind, eventTime, now, user.timeZone) : null;
        await store.updateEvent(db, user.id, action.eventId, { title: action.title, dateTime, done: action.done, remindAt: namedAt ?? (dateTime ? null : undefined), allDay: action.allDay });
        const line = eventLine({ ...updated, title: action.title ?? updated.title, dateTime: dateTime?.toISOString() ?? updated.dateTime, allDay: true }, user.timeZone);
        if (silent && action.done === undefined) return `Updated: ${line}`;
        if (namedAt) return `${line}. I'll text you at ${formatTime(toLocal(namedAt, user.timeZone).toISOString().slice(11, 16))}.`;
        if (action.remind && eventTime) return `${line}. ${allDayRemindNote(user.sendTime, localDate(eventTime, user.timeZone) === localDate(now, user.timeZone))}`;
        if (action.done !== undefined && !action.title && !dateTime) return `${action.done ? "Done" : "Not done"}: ${line}`;
        return `Updated: ${line}`;
      }
      // A Canvas item keeps an hour-early reminder when no time is named, since one at the deadline is too late to act on;
      // a time they name wins (Mr. Levine, 2026-11-17).
      const remind = action.remind;
      // A time they named that has already passed gets no reminder, not one at the event's time instead.
      if (typeof remind === "object" && eventTime && !askedRemindAt(remind, eventTime, now, user.timeZone) && !action.title && !dateTime && action.done === undefined) {
        return "That time has already passed, so no reminder.";
      }
      // A repeat gets no automatic reminder: it's in every digest before it.
      const askedBefore = updated.repeat === "daily" || (updated.remindAt !== null && updated.remindAt === updated.dateTime);
      const asked = remind && eventTime ? (askedRemindAt(remind, eventTime, now, user.timeZone) ?? eventTime) : undefined;
      // A repeat's reminder can only be one the user asked for, so a moved repeat keeps it the same time before, an hour
      // early or at the time, as its next time does (reflect 2026-11-10: "this week only, tennis is tuesday" left the
      // hour-early reminder on Wednesday).
      const remindAt = asked ?? (dateTime && movedRemindAt(updated, dateTime, user, now));
      await store.updateEvent(db, user.id, action.eventId, { title: action.title, dateTime, done: action.done, remindAt, allDay: action.allDay });
      const title = action.title ?? titleOf(action.eventId);
      const willRemind = remind && eventTime && eventTime > now;
      if (remind && !action.title && !dateTime && action.done === undefined) {
        if (!willRemind) return `${title} has already passed, so no reminder.`;
        if (silent) return `Updated: ${eventLine(updated, user.timeZone)}`;
        return `${reminderNote(asked!, eventTime!, user.timeZone).replace(/.$/, ":")} ${eventLine(updated, user.timeZone)}`;
      }
      if (action.done !== undefined && !action.title && !dateTime) return `${action.done ? "Done" : "Not done"}: ${title}`;
      const line = `Updated: ${eventLine({ ...updated, title, dateTime: dateTime?.toISOString() ?? updated.dateTime, done: action.done ?? updated.done, allDay: false }, user.timeZone)}`;
      if (silent) return line;
      if (willRemind) return `${line}. ${reminderNote(asked!, eventTime!, user.timeZone)}`;
      const note = dateTime && !remind && !askedBefore && !updated.repeat && timingNote(title, dateTime, remindAt ?? null, user, now);
      return note ? `${line}\n${note}` : line;
    }
    case "deleteEvent": {
      // Nothing saved by that name: nothing is added, and the reply lists that day (reflect 2026-11-12).
      if (action.eventId === null) {
        const day = action.localDate ? { date: action.localDate, events: await eventsOnDay(db, user, now, action.localDate) } : undefined;
        return notFoundText(action.title, day, user.timeZone, now);
      }
      // The reply carries the date, so "bring it back" can restore it.
      const deleted = events.find((event) => event.id === action.eventId)!;
      // A pulled item (like Canvas) still exists where it came from, so deleting it hides it (decided 2026-10-29).
      if (deleted.externalId) {
        const matched = { classes: [], groups: [], types: [], items: [deleted], unknown: [] };
        await saveHiding(db, user, matched, true);
        return hiddenText(matched, true, { courses: [], groups: [] }, connectWords, user.timeZone);
      }
      await store.deleteEvent(db, user.id, action.eventId);
      const line = deleted.repeat && deleted.dateTime ? repeatLine(deleted.title, deleted.repeat, new Date(deleted.dateTime), user.timeZone, !!deleted.allDay) : eventLine(deleted, user.timeZone, now);
      return `Deleted: ${line}`;
    }
    case "createFeedback":
      await store.createFeedback(db, user.id, action.body);
      return action.feature
        ? "Sorry, I'm not advanced enough to do that yet. It's been filed as something we'll try to do in a future update."
        : "Thanks for the feedback!";
    case "updateUser": {
      const { hide, show, ...settings } = action.changes;
      const replies: string[] = [];
      // A name or greeting with a slur or strong profanity isn't saved, and the reply asks for another (decided
      // 2026-11-06). Lists would leave it out anyway (see opener).
      if (isBlocked(settings.name)) {
        delete settings.name;
        replies.push(BLOCKED_NAME_TEXT);
      }
      if (isBlocked(settings.greeting)) {
        delete settings.greeting;
        replies.push(BLOCKED_GREETING_TEXT);
      }
      // A setting texted to the value it already has is left alone and says so (Reflect Nov 19 slice 6).
      const current: UserChanges = {
        sendTime: user.sendTime,
        timeZone: user.timeZone,
        lookAheadDays: user.lookAheadDays,
        skipDays: user.skipDays,
        maxItems: user.maxItems ?? DEFAULT_MAX_ITEMS,
        showClass: user.showClass ?? DEFAULT_SHOW_CLASS,
      };
      const same: UserChanges = {};
      for (const key of ["sendTime", "timeZone", "lookAheadDays", "skipDays", "maxItems", "showClass"] as const) {
        if (settings[key] === undefined || JSON.stringify(settings[key]) !== JSON.stringify(current[key])) continue;
        (same as Record<string, unknown>)[key] = settings[key];
        delete settings[key];
      }
      if (Object.keys(settings).length) {
        const before = opener(user);
        const followsTime = !!settings.greeting && savedGreeting(settings.greeting) === null;
        await saveSettings(db, user, settings, now); // later actions in the same text use the new settings
        // A new greeting or name shows the opener lists will have, next to the old one (decided 2026-10-30).
        const { greeting, name, ...others } = settings;
        if (Object.keys(others).length) replies.push(userChanges(others));
        if (greeting !== undefined || name !== undefined) replies.push(openerChangeText(before, opener(user), user.lookAheadDays, followsTime));
      }
      if (Object.keys(same).length) replies.push(alreadySetText(same));
      // Hiding a class or item type removes its items now, and a group's go with a pull after the reply. Showing one
      // brings its items back with that pull. A single item is flagged hidden or shown right away.
      for (const [words, hiding] of [[hide, true], [show, false]] as const) {
        if (!words?.length) continue;
        const yours = await store.listCourses(db, user.id);
        const items = hiding ? events.filter((event) => event.externalId) : await store.listHiddenEvents(db, user.id, now);
        const matched = matchHidden(words, { ...yours, items });
        if (await saveHiding(db, user, matched, hiding)) after.pull = true;
        replies.push(hiddenText(matched, hiding, yours, connectWords, user.timeZone));
      }
      // Never an empty reply, which sends nothing: a change that came to nothing still says where the list stands.
      if (!replies.length) replies.push(alreadySetText({ sendTime: user.sendTime }));
      return replies.join("\n");
    }
  }
}

// The end of the reply for a new or moved event, if its timing needs one: why it gets an automatic reminder, or, for one
// earlier on a later day than that day's digest, how to get a heads-up on the day (decided 2026-10-27).
function timingNote(title: string, dateTime: Date, auto: Date | null, user: store.User, now: Date): string | undefined {
  const digest = digestOn(dateTime, user);
  if (auto) return autoReminderNote(auto, !!digest && dateTime < digest, user.sendTime, user.timeZone);
  const laterDay = localDate(dateTime, user.timeZone) > localDate(now, user.timeZone);
  if (digest && dateTime < digest && laterDay) return earlyEventNote(title, dateTime, user.sendTime, user.timeZone);
}

// When a reminder the user asked for goes out: at the time, an hour before for an appointment ("early",
// decided 2026-10-27), or at a time they named (reflect 2026-11-17). Null once the time has passed; an early one whose
// hour has started goes out at the time.
function askedRemindAt(remind: Remind, dateTime: Date, now: Date, timeZone: string): Date | null {
  if (typeof remind === "object") {
    const at = localToUtc(remind.at, timeZone);
    return at > now ? at : null;
  }
  const early = new Date(dateTime.getTime() - 60 * 60_000);
  if (remind === "early" && early > now) return early;
  return dateTime > now ? dateTime : null;
}
