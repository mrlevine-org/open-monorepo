// The new MyTextMate Worker (#19). For now it only works out lists and reminders (src/morning.ts, src/reminders.ts) and sends nothing.
import type { BatchDb } from "./list.ts";
import { type Batch, batches, summary, workOut } from "./morning.ts";
import { remindersDue } from "./reminders.ts";

interface Env {
  DB: D1Database;
  LISTS: Queue<Batch>;
}

const d1 = (db: D1Database): BatchDb => ({
  all: async <T>(sql: string, ...params: (string | number | null)[]) => (await db.prepare(sql).bind(...params).all<T>()).results,
  batch: async (statements) => void (await db.batch(statements.map(({ sql, params }) => db.prepare(sql).bind(...params)))),
});

export default {
  // Every minute: queue everyone due a list, in batches (sendBatch takes at most 100 messages), and count the reminder
  // and habit texts due. A quiet minute logs nothing.
  async scheduled(controller, env) {
    const now = new Date(controller.scheduledTime);
    const queued = await batches(d1(env.DB), now);
    for (let i = 0; i < queued.length; i += 100) await env.LISTS.sendBatch(queued.slice(i, i + 100).map((body) => ({ body })));
    if (queued.length) {
      const people = queued.reduce((sum, batch) => sum + batch.personIds.length, 0);
      console.log(`List run: ${people} people queued in ${queued.length} batch${queued.length === 1 ? "" : "es"}`);
    }
    const texts = await remindersDue(d1(env.DB), now);
    if (texts.length) {
      const habits = texts.filter((text) => text.kind === "habit").length;
      console.log(`Reminder run: ${texts.length} texts worked out (${habits} habit, ${texts.length - habits} reminder), 0 sent`);
    }
  },

  // Each batch: work out its lists and log one line of counts.
  async queue(messages, env) {
    for (const message of messages.messages) {
      console.log(summary(await workOut(d1(env.DB), message.body.personIds, new Date(message.body.now))));
      message.ack();
    }
  },
} satisfies ExportedHandler<Env, Batch>;
