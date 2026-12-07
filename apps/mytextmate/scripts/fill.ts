// Turns an export of the old database into INSERTs for the new one (#19, ADR 0001).
//
//   npx wrangler d1 export mytextmate --remote --output ~/secrets/mytextmate-old.sql   (in the old repo)
//   node scripts/fill.ts ~/secrets/mytextmate-old.sql ~/secrets/mytextmate-new.sql
//
// Both files hold people's data: keep them in ~/secrets/, never in this repo.
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FILL_SQL, NEW_TABLES } from "../src/fill.ts";

const [exportPath, outPath] = process.argv.slice(2);
if (!exportPath || !outPath) {
  console.error("Usage: node scripts/fill.ts <old export .sql> <new inserts .sql>");
  process.exit(1);
}

const oldPath = join(mkdtempSync(join(tmpdir(), "mytextmate-")), "old.sqlite");
// Old rows whose person is gone must load, so the fill can leave them behind.
const old = new DatabaseSync(oldPath, { enableForeignKeyConstraints: false });
old.exec(readFileSync(exportPath, "utf8"));
old.close();

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
db.exec(`ATTACH DATABASE '${oldPath}' AS old`);
db.exec(FILL_SQL);

const quote = (value: unknown) =>
  value === null ? "NULL" : typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value);

const lines: string[] = [];
for (const table of NEW_TABLES) {
  const rows = db.prepare(`SELECT * FROM ${table}`).all();
  for (const row of rows) {
    lines.push(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.values(row).map(quote).join(", ")});`);
  }
  console.log(`${table}: ${rows.length}`);
}
writeFileSync(outPath, lines.join("\n") + "\n");
