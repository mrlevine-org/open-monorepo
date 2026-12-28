// Production's D1 database for scripts, through wrangler's login. Runs wrangler with this Node directly, never through a
// shell, so SQL with quotes works the same on Windows, macOS and Linux.

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const WRANGLER = join(dirname(createRequire(import.meta.url).resolve("wrangler/package.json")), "bin/wrangler.js");
export { WRANGLER };

// The rows of one statement. Tried up to 3 times: D1 sometimes refuses for a moment (code 7403, 2026-11-03).
export function d1(sql) {
  for (let attempt = 1; ; attempt++) {
    try {
      const out = execFileSync(process.execPath, [WRANGLER, "d1", "execute", "mytextmate", "--remote", "--json", "--command", sql], {
        encoding: "utf8",
        maxBuffer: 1 << 28,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return JSON.parse(out.slice(out.indexOf("[")))[0].results;
    } catch (error) {
      if (attempt === 3) throw new Error(`wrangler failed: ${error.stdout || error.stderr || error.message}`);
      execFileSync(process.execPath, ["-e", "setTimeout(() => {}, 3000)"]);
    }
  }
}

// A SQL string literal.
export const quote = (text) => `'${String(text).replace(/'/g, "''")}'`;
