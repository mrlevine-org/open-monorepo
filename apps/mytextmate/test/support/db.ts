import { DatabaseSync } from "node:sqlite";
import type { BatchDb } from "../../src/list.ts";
import { MIGRATIONS } from "../../scripts/migrations.ts";

// A new database with the real tables, then `sql` (made-up rows only), behind the list's small Db interface.
export function database(sql: string): BatchDb {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(MIGRATIONS);
  sqlite.exec(sql);
  return {
    all: async <T>(query: string, ...params: (string | number | null)[]) => sqlite.prepare(query).all(...params) as T[],
    // All or nothing, as D1's batch is.
    batch: async (statements) => {
      sqlite.exec("BEGIN");
      try {
        for (const { sql, params } of statements) sqlite.prepare(sql).run(...params);
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
