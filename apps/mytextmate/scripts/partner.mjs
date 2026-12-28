// Our partner school, for scripts: the same settings as the Worker secret PARTNER_SCHOOL (src/partner.ts), from the
// private copy on Mr. Levine's computer.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const partner = JSON.parse(readFileSync(join(homedir(), "secrets", "mytextmate-partner-school.json"), "utf8"));
