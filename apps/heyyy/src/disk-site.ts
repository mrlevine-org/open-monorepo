// A site folder on disk for the agent (ADR 0022), and its check: used by scripts/answer-request.ts in the request
// Action, never by the Worker. Nothing here follows a link (symlink), so no path can reach outside the folder.
import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import type { SiteCheck, SiteFiles } from "./agent.ts";

export function diskSite(root: string): SiteFiles {
  // The full path, after checking that nothing on the way to it is a link. Paths come checked by agent.ts.
  async function at(path: string): Promise<string> {
    let here = root;
    for (const part of path.split("/")) {
      here = join(here, part);
      const stat = await lstat(here).catch(() => null);
      if (stat?.isSymbolicLink()) throw new Error("A link is in the way.");
    }
    return here;
  }
  async function walk(dir: string, prefix: string): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const found: string[] = [];
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) found.push(...(await walk(join(dir, entry.name), path)));
      else if (entry.isFile()) found.push(path);
    }
    return found;
  }
  return {
    async list(dir) {
      return walk(dir ? await at(dir) : root, dir);
    },
    async read(path) {
      const full = await at(path);
      const stat = await lstat(full).catch(() => null);
      return stat?.isFile() ? readFile(full, "utf8") : null;
    },
    async write(path, contents) {
      const full = await at(path);
      await mkdir(dirname(full), { recursive: true });
      await at(path);
      await writeFile(full, contents);
    },
    async writeBytes(path, bytes) {
      const full = await at(path);
      await mkdir(dirname(full), { recursive: true });
      await at(path);
      await writeFile(full, bytes);
    },
    async remove(path) {
      await rm(await at(path), { recursive: true, force: true });
    },
    async move(from, to) {
      const target = await at(to);
      await mkdir(dirname(target), { recursive: true });
      await rename(await at(from), target);
    },
    async exists(path) {
      return (await lstat(await at(path)).catch(() => null)) !== null;
    },
  };
}

const CHECK_TIMEOUT_MS = 180_000;
const MAX_FEEDBACK = 3000;

// Builds the site with Hugo, then runs the site's own tests (test/*.test.mjs). Both run with only PATH and HOME,
// so nothing the agent wrote into a page or template can read a key.
export function siteCheck(root: string): SiteCheck {
  return async () => {
    const out = await mkdtemp(join(tmpdir(), "heyyy-check-"));
    try {
      const build = await run("hugo", ["--gc", "--quiet", "--destination", out], root);
      if (!build.ok) return { ok: false, feedback: `Hugo couldn't build the site:\n${tail(build.output)}` };
      const tests = (await readdir(join(root, "test")).catch(() => [])).filter((file) => file.endsWith(".test.mjs")).map((file) => `test${sep}${file}`);
      if (tests.length === 0) return { ok: true };
      const tested = await run(process.execPath, ["--test", ...tests], root);
      return tested.ok ? { ok: true } : { ok: false, feedback: `The site's tests failed:\n${failures(tested.output)}` };
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  };
}

function run(command: string, args: string[], cwd: string): Promise<{ ok: boolean; output: string }> {
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "/tmp" };
  return new Promise((resolve) => {
    execFile(command, args, { cwd, env, timeout: CHECK_TIMEOUT_MS, maxBuffer: 10_000_000 }, (error, stdout, stderr) => {
      resolve({ ok: !error, output: `${stdout}${stderr}` });
    });
  });
}

// The lines that say what failed, for the model: a test's name and its assertion, not the whole report.
export function failures(output: string): string {
  const lines = output.split("\n");
  const useful = lines.filter((line) => /not ok|✖|Error|expected|actual|assert/i.test(line) && !/^#|ℹ/.test(line.trim()));
  return tail((useful.length ? useful : lines).join("\n"));
}

function tail(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_FEEDBACK ? `...${trimmed.slice(-MAX_FEEDBACK)}` : trimmed;
}
