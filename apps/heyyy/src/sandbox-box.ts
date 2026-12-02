// The real build container: a Cloudflare Sandbox with a pinned Hugo (Dockerfile).
// Kept apart from build.ts because the Sandbox SDK only loads on Workers, not in Node's tests.
import { getSandbox, type Sandbox } from "@cloudflare/sandbox";
import { withGit } from "@cloudflare/sandbox/git";
import type { BuildBox } from "./build.ts";

// One container per site, reused while warm (it sleeps after 10 idle minutes by default).
// The git extension injects the read token into git's requests from the Worker, so it never sits in the container.
export function sandboxBox(namespace: DurableObjectNamespace<Sandbox>, name: string): BuildBox {
  const sandbox = getSandbox(namespace, `build-${name}`);
  return {
    async clone(remote, password, dir) {
      const host = new URL(remote).host;
      const git = withGit(sandbox, { auth: { hosts: { [host]: { token: password, username: "x", type: "basic" } } } });
      await git.checkout(remote, { targetDir: dir, depth: 1, cloneTimeoutMs: 60_000 });
    },
    async run(argv, cwd) {
      const process = await sandbox.exec(argv, { cwd, timeout: 120_000 });
      const output = await process.output({ encoding: "utf8" });
      return { exitCode: output.exitCode, stdout: output.stdout, stderr: output.stderr };
    },
    async list(dir) {
      const { files } = await sandbox.listFiles(dir, { recursive: true, includeHidden: true });
      return files.filter((file) => file.type === "file").map((file) => ({ path: file.relativePath, size: file.size }));
    },
  };
}
