// The new MyTextMate Worker (#19). For now it only works out lists and reminders (src/morning.ts, src/reminders.ts) and sends nothing.
import type { BatchDb } from "./list.ts";
import { type Batch, batches, PULL_RETRY_SECONDS, summary, workOut } from "./morning.ts";
import { remindersDue } from "./reminders.ts";

interface Env {
  DB: D1Database;
  LISTS: Queue<Batch>;
  // Canvas's secrets, set only at cutover, after the old Worker stops (ADR 0003): only one Worker ever calls Canvas,
  // since a token refresh cancels the other's token. Until both are set, nothing here calls Canvas.
  CANVAS_CLIENT_SECRET?: string;
  CONNECTIONS_KEY?: string;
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

  // Each batch: pull Canvas (once its secrets are set), work out its lists and log one line of counts. A person whose
  // pull failed goes back on the queue alone, a few minutes later.
  async queue(messages, env) {
    const canvas =
      env.CANVAS_CLIENT_SECRET && env.CONNECTIONS_KEY ? { secrets: { clientSecret: env.CANVAS_CLIENT_SECRET, connectionsKey: env.CONNECTIONS_KEY } } : undefined;
    for (const message of messages.messages) {
      const { personIds, now, attempt = 0 } = message.body;
      const held: string[] = [];
      console.log(summary(await workOut(d1(env.DB), personIds, new Date(now), { canvas, attempt, hold: (id) => held.push(id) })));
      for (const id of held) await env.LISTS.send({ personIds: [id], now, attempt: attempt + 1 }, { delaySeconds: PULL_RETRY_SECONDS });
      message.ack();
    }
  },
} satisfies ExportedHandler<Env, Batch>;
