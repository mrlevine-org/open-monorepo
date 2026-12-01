// Runs every app's and package's own `test` script. Does nothing while there are none yet,
// because npm itself fails with "No workspaces found" when apps/ and packages/ are empty.
import { existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

const hasWorkspace = ["apps", "packages"].some(
  (dir) => existsSync(dir) && readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isDirectory()),
);
if (!hasWorkspace) process.exit(0);

const run = spawnSync("npm", ["test", "--workspaces", "--if-present"], { stdio: "inherit", shell: true });
process.exit(run.status ?? 1);
