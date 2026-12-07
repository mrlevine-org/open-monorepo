// The new MyTextMate Worker (#19). For now it only runs the list run (src/morning.ts) and sends nothing.
import type { Db } from "./list.ts";
import { type Batch, batches, summary, workOut } from "./morning.ts";

interface Env {
  DB: D1Database;
  LISTS: Queue<Batch>;
}

const d1 = (db: D1Database): Db => ({
  all: async <T>(sql: string, ...params: (string | number)[]) => (await db.prepare(sql).bind(...params).all<T>()).results,
});

export default {
  // Every minute: queue everyone due a list, in batches (sendBatch takes at most 100 messages). A quiet minute logs nothing.
  async scheduled(controller, env) {
    const queued = await batches(d1(env.DB), new Date(controller.scheduledTime));
    if (!queued.length) return;
    for (let i = 0; i < queued.length; i += 100) await env.LISTS.sendBatch(queued.slice(i, i + 100).map((body) => ({ body })));
    const people = queued.reduce((sum, batch) => sum + batch.personIds.length, 0);
    console.log(`List run: ${people} people queued in ${queued.length} batch${queued.length === 1 ? "" : "es"}`);
  },

  // Each batch: work out its lists and log one line of counts.
  async queue(messages, env) {
    for (const message of messages.messages) {
      console.log(summary(await workOut(d1(env.DB), message.body.personIds, new Date(message.body.now))));
      message.ack();
    }
  },
} satisfies ExportedHandler<Env, Batch>;
