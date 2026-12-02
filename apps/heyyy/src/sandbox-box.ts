// The real build container: a Cloudflare Sandbox with a pinned Hugo (Dockerfile).
// Kept apart from build.ts because the Sandbox SDK only loads on Workers, not in Node's tests.
import { getSandbox, type Sandbox } from "@cloudflare/sandbox";
import type { BuildBox } from "./build.ts";

// One container per site, reused while warm (it sleeps after 10 idle minutes by default).
export function sandboxBox(namespace: DurableObjectNamespace<Sandbox>, name: string): BuildBox {
  const sandbox = getSandbox(namespace, `build-${name}`);

  async function run(argv: [string, ...string[]], cwd: string, env?: Record<string, string>) {
    const process = await sandbox.exec(argv, { cwd, env, timeout: 120_000 });
    const output = await process.output({ encoding: "utf8" });
    return { exitCode: output.exitCode, stdout: output.stdout, stderr: output.stderr };
  }

  return {
    // The read token (2 minutes, this repo only) goes to this one git process as an HTTP header,
    // never into the command line, .git/config, or the environment Hugo runs in.
    async clone(remote, password, dir) {
      const header = `Authorization: Basic ${btoa(`x:${password}`)}`;
      const env = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.extraHeader", GIT_CONFIG_VALUE_0: header, GIT_TERMINAL_PROMPT: "0" };
      const result = await run(["git", "clone", "--depth", "1", "--quiet", remote, dir], "/workspace", env);
      if (result.exitCode !== 0) throw new Error(`git clone exited ${result.exitCode}: ${result.stderr.trim()}`);
    },
    run: (argv, cwd) => run(argv, cwd),
    async list(dir) {
      const { files } = await sandbox.listFiles(dir, { recursive: true, includeHidden: true });
      return files.filter((file) => file.type === "file").map((file) => ({ path: file.relativePath, size: file.size }));
    },
    async read(path) {
      const file = await sandbox.readFile(path, { encoding: "none" });
      return { body: file.content, size: file.size };
    },
  };
}
