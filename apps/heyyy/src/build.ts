// Builds a site with a pinned Hugo inside a Cloudflare Sandbox (#75, ADR 0005).
// The container clones the site's repo from Artifacts with a short-lived read token (sandbox-box.ts).
import { gitPassword } from "./sites.ts";

// The parts of an Artifacts repo a build needs (https://developers.cloudflare.com/artifacts/api/workers-binding/).
export interface SiteRepos {
  get(name: string): Promise<{
    info(): Promise<{ remote: string }>;
    createToken(scope: "read" | "write", ttl: number): Promise<{ plaintext: string }>;
  }>;
}

// What a build does in its container. The real one is `sandboxBox`; tests use a fake.
export interface BuildBox {
  // `full` clones the whole history, which undo needs; everything else only needs the latest files.
  clone(remote: string, password: string, dir: string, full?: boolean): Promise<void>;
  run(argv: [string, ...string[]], cwd: string): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  list(dir: string): Promise<BuiltFile[]>;
  read(path: string): Promise<{ body: ReadableStream<Uint8Array>; size: number }>;
}

export interface BuiltFile {
  path: string;
  size: number;
}

export type BuildResult =
  | { ok: true; name: string; commit: string; pages: number; files: BuiltFile[]; ms: number }
  | { ok: false; name: string; reason: string; log: string };

const SOURCE = "/workspace/site";
export const OUTPUT = "/workspace/public";
const TOKEN_TTL_SECONDS = 120; // Artifacts' minimum is 60; a clone takes seconds.
const LOG_TAIL = 2000;

export async function buildSite(repos: SiteRepos, box: BuildBox, name: string, now = () => Date.now()): Promise<BuildResult> {
  const started = now();
  const repo = await repos.get(name);
  const { remote } = await repo.info();
  const { plaintext } = await repo.createToken("read", TOKEN_TTL_SECONDS);

  // The container may be warm from an earlier build, so start from empty folders.
  await box.run(["rm", "-rf", SOURCE, OUTPUT], "/workspace");
  try {
    await box.clone(remote, gitPassword(plaintext), SOURCE);
  } catch (error) {
    return { ok: false, name, reason: "heyyy couldn't fetch the site's files.", log: tail(String(error)) };
  }

  const head = await box.run(["git", "rev-parse", "HEAD"], SOURCE);
  const hugo = await runHugo(box, name, SOURCE);
  if (!hugo.ok) return { ok: false, name, reason: "Hugo couldn't build the site.", log: hugo.log };

  const files = (await box.list(OUTPUT)).sort((a, b) => a.path.localeCompare(b.path));
  const pages = files.filter((file) => file.path.endsWith(".html")).length;
  return { ok: true, name, commit: head.stdout.trim(), pages, files, ms: now() - started };
}

// Builds the Hugo site in `source` into OUTPUT, as visitors will see it at <name>.heyyy.website.
export async function runHugo(box: BuildBox, name: string, source: string): Promise<{ ok: true } | { ok: false; log: string }> {
  const hugo = await box.run(["hugo", "--minify", "--baseURL", `https://${name}.heyyy.website/`, "--destination", OUTPUT], source);
  return hugo.exitCode === 0 ? { ok: true } : { ok: false, log: tail(`${hugo.stdout}\n${hugo.stderr}`) };
}

function tail(text: string): string {
  return text.length > LOG_TAIL ? text.slice(-LOG_TAIL) : text;
}
