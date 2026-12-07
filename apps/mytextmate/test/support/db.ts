import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { Db } from "../../src/list.ts";

// A new database with the real tables, then `sql` (made-up rows only), behind the list's small Db interface.
export function database(sql: string): Db {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../../migrations/0001_init.sql", import.meta.url), "utf8"));
  sqlite.exec(sql);
  return { all: async <T>(query: string, ...params: (string | number)[]) => sqlite.prepare(query).all(...params) as T[] };
}
