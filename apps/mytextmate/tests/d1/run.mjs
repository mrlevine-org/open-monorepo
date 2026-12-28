// Checks the wrangler path d1.mjs runs is a file that exists, found from either folder. No Cloudflare.

import { existsSync } from "node:fs";
import { WRANGLER } from "../../scripts/d1.mjs";

if (!existsSync(WRANGLER)) {
  console.log(`FAIL  wrangler path is not a file: ${WRANGLER}`);
  process.exit(1);
}
console.log(`pass  wrangler path is a file: ${WRANGLER}`);
