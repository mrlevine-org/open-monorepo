import { DEFAULT_TIME_ZONE } from "./defaults";
import type { Output } from "./output";
import { sendText } from "./send";
import * as store from "./store";
import { formatForUser } from "./time";

// Texts in that aren't handled yet (Mr. Levine, 2026-11-14, after 8 texts were lost to a 30-second limit Nov 4 to
// 13): handling a text is the core service, so MyTextMate keeps trying on its own and the person never has to resend.
// The every-minute job runs this:
// - a text whose try ended (the AI didn't answer) or stopped (5 minutes with no result) is tried again;
// - one still waiting after 2 minutes gets one note that we have it, never repeated;
// - one that stopped after changes began is never run again, since they'd apply twice: it's flagged ("broke") and the
//   person is told to check their list;
// - after 24 hours it's given up on ("gaveUp"), with an apology asking them to send it again.
// /reflect lists "broke" and "gaveUp" under Broke.
const TRY_MS = 5 * 60_000;
const NOTE_MS = 2 * 60_000;
const GIVE_UP_MS = 24 * 60 * 60_000;

export const SLOW_TEXT = "MyTextMate is running slow right now. I have your text and will handle it as soon as I can.";
export const brokeText = (when: string) => `Sorry, something went wrong with the text you sent ${when}. Reply "what's coming up" to check your list.`;
export const gaveUpText = (when: string) => `Sorry, MyTextMate couldn't handle the text you sent ${when}. Please send it again.`;

export async function sweepPendingTexts({
  db,
  outputs,
  now,
  retry,
}: {
  db: D1Database;
  outputs: Record<string, Output>;
  now: Date;
  retry: (textIds: string[]) => Promise<void>; // hands texts back to be handled (the TEXTS queue)
}): Promise<void> {
  const again: string[] = [];
  for (const text of await store.listPendingTexts(db)) {
    const output = outputs[text.input];
    const to = output && { output, address: text.address };
    const when = formatForUser(text.createdAt, text.timeZone ?? DEFAULT_TIME_ZONE);
    const waited = now.getTime() - text.createdAt.getTime();
    const stopped = now.getTime() - text.tryAt.getTime() >= TRY_MS;
    if (text.applying) {
      if (!stopped) continue;
      await store.finishText(db, text.id, { actions: "broke", error: "stopped after changes began" });
      await sendText(db, to, { userId: text.userId, kind: "reply", body: brokeText(when), replyTo: text.id });
      console.error(`Text in ${text.id} stopped after changes began`);
    } else if (waited >= GIVE_UP_MS) {
      await store.finishText(db, text.id, { actions: "gaveUp", error: "not handled in 24 hours" });
      await sendText(db, to, { userId: text.userId, kind: "reply", body: gaveUpText(when), replyTo: text.id });
      console.error(`Text in ${text.id} given up on after 24 hours`);
    } else {
      if (waited >= NOTE_MS && !text.notedAt) {
        await store.notePendingText(db, text.id, now);
        await sendText(db, to, { userId: text.userId, kind: "reply", body: SLOW_TEXT, replyTo: text.id });
      }
      if (stopped && (await store.claimPendingText(db, text.id, text.tryAt, now))) again.push(text.id);
    }
  }
  if (again.length) await retry(again);
}
