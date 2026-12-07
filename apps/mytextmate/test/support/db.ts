import { DatabaseSync } from "node:sqlite";
import type { Db } from "../../src/list.ts";
import { MIGRATIONS } from "../../scripts/migrations.ts";

// A new database with the real tables, then `sql` (made-up rows only), behind the list's small Db interface.
export function database(sql: string): Db {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(MIGRATIONS);
  sqlite.exec(sql);
  return { all: async <T>(query: string, ...params: (string | number | null)[]) => sqlite.prepare(query).all(...params) as T[] };
}
