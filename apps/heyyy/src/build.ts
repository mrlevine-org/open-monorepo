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
  clone(remote: string, password: string, dir: string): Promise<void>;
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
  const hugo = await box.run(["hugo", "--minify", "--baseURL", `https://${name}.heyyy.website/`, "--destination", OUTPUT], SOURCE);
  if (hugo.exitCode !== 0) {
    return { ok: false, name, reason: "Hugo couldn't build the site.", log: tail(`${hugo.stdout}\n${hugo.stderr}`) };
  }

  const files = (await box.list(OUTPUT)).sort((a, b) => a.path.localeCompare(b.path));
  const pages = files.filter((file) => file.path.endsWith(".html")).length;
  return { ok: true, name, commit: head.stdout.trim(), pages, files, ms: now() - started };
}

function tail(text: string): string {
  return text.length > LOG_TAIL ? text.slice(-LOG_TAIL) : text;
}
