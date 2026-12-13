// A stand-in for Cloudflare D1 on Node's built-in SQLite, with every migration applied, so core code can be tested
// without wrangler. `failOnce` makes the next query matching a pattern throw, like a brief D1 error.
// Pass `sqlite` to wrap a database already there instead, like the move script's copy of production.

import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export function fakeD1(sqlite = migrated()) {

  const failures: { pattern: RegExp; times: number }[] = [];
  const check = (sql: string) => {
    const failure = failures.find((f) => f.times > 0 && f.pattern.test(sql));
    if (failure) {
      failure.times--;
      throw new Error(`D1_ERROR: forced failure (${failure.pattern})`);
    }
  };

  const statement = (sql: string, args: unknown[] = []) => ({
    bind: (...values: unknown[]) => statement(sql, values),
    // Like D1's, a query that returns rows (a SELECT in a batch) gives them as results.
    async run() {
      check(sql);
      const prepared = sqlite.prepare(sql);
      if (prepared.columns().length) return { results: prepared.all(...(args as never[])), meta: { changes: 0 } };
      const result = prepared.run(...(args as never[]));
      return { results: [], meta: { changes: Number(result.changes) } };
    },
    async first<T>() {
      check(sql);
      return (sqlite.prepare(sql).get(...(args as never[])) ?? null) as T | null;
    },
    async all<T>() {
      check(sql);
      return { results: sqlite.prepare(sql).all(...(args as never[])) as T[] };
    },
  });

  return {
    db: {
      prepare: (sql: string) => statement(sql),
      // All or nothing, like D1's batch.
      async batch(statements: ReturnType<typeof statement>[]) {
        sqlite.exec("BEGIN");
        try {
          const results = [];
          for (const each of statements) results.push(await each.run());
          sqlite.exec("COMMIT");
          return results;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      },
    } as unknown as D1Database,
    sqlite,
    failOnce(pattern: RegExp, times = 1) {
      failures.push({ pattern, times });
    },
  };
}

function migrated(): DatabaseSync {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").sort()) sqlite.exec(readFileSync(`migrations/${file}`, "utf8"));
  return sqlite;
}
