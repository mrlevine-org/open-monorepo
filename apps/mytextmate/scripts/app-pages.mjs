// Builds the app (app/) into public/app, for the Worker to serve at app.mytextmate.com (#1337). Wrangler runs it before
// each deploy and local run (wrangler.jsonc); a build newer than every source file is kept.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const app = join(import.meta.dirname, "../app");
const built = join(import.meta.dirname, "../public/app/index.html");

const changedAt = (path) => (statSync(path).isDirectory() ? Math.max(0, ...readdirSync(path).map((name) => changedAt(join(path, name)))) : statSync(path).mtimeMs);
const sources = Math.max(...["src", "public", "angular.json", "package-lock.json"].map((path) => changedAt(join(app, path))));

if (!existsSync(built) || statSync(built).mtimeMs < sources) {
  const run = (...command) => execFileSync(command[0], command.slice(1), { cwd: app, stdio: ["ignore", "ignore", "inherit"] });
  if (!existsSync(join(app, "node_modules"))) run("npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund");
  run("npx", "ng", "build", "--configuration", "production,live,web");
}
