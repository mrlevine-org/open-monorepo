// Every migration in order, as one script: the new tables as D1 has them, for the tests and the scripts' SQLite.
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../migrations/", import.meta.url);
export const MIGRATIONS = readdirSync(dir)
  .filter((file) => file.endsWith(".sql"))
  .sort()
  .map((file) => readFileSync(new URL(file, dir), "utf8"))
  .join("\n");
