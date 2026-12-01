// A short-lived filesystem in memory, just enough for isomorphic-git to build a commit inside a Worker.
// Cloudflare's Artifacts example uses the same idea: https://developers.cloudflare.com/artifacts/examples/isomorphic-git/

type Entry = { kind: "file"; data: Uint8Array; mtimeMs: number } | { kind: "dir"; mtimeMs: number };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function fail(code: string, path: string): never {
  throw Object.assign(new Error(`${code}: ${path}`), { code });
}

function normalize(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return "/" + parts.join("/");
}

function parent(path: string): string {
  return normalize(path.slice(0, path.lastIndexOf("/")) || "/");
}

function wantsText(options: unknown): boolean {
  return options === "utf8" || (typeof options === "object" && options !== null && (options as { encoding?: string }).encoding === "utf8");
}

export class MemoryFS {
  private entries = new Map<string, Entry>([["/", { kind: "dir", mtimeMs: Date.now() }]]);
  private inode = new Map<string, number>();

  readonly promises = {
    readFile: async (path: string, options?: unknown): Promise<Uint8Array | string> => {
      const entry = this.entries.get(normalize(path));
      if (!entry) fail("ENOENT", path);
      if (entry.kind !== "file") fail("EISDIR", path);
      return wantsText(options) ? decoder.decode(entry.data) : entry.data;
    },

    writeFile: async (path: string, data: Uint8Array | string): Promise<void> => {
      const at = normalize(path);
      await this.promises.mkdir(parent(at), { recursive: true });
      this.entries.set(at, { kind: "file", data: typeof data === "string" ? encoder.encode(data) : new Uint8Array(data), mtimeMs: Date.now() });
    },

    unlink: async (path: string): Promise<void> => {
      const at = normalize(path);
      if (this.entries.get(at)?.kind !== "file") fail("ENOENT", path);
      this.entries.delete(at);
    },

    readdir: async (path: string): Promise<string[]> => {
      const at = normalize(path);
      const entry = this.entries.get(at);
      if (!entry) fail("ENOENT", path);
      if (entry.kind !== "dir") fail("ENOTDIR", path);
      const prefix = at === "/" ? "/" : `${at}/`;
      return [...this.entries.keys()].filter((key) => key !== at && key.startsWith(prefix) && !key.slice(prefix.length).includes("/")).map((key) => key.slice(prefix.length));
    },

    mkdir: async (path: string, options?: { recursive?: boolean }): Promise<void> => {
      const at = normalize(path);
      const existing = this.entries.get(at);
      if (existing) {
        if (existing.kind === "dir" && options?.recursive) return;
        fail("EEXIST", path);
      }
      const above = parent(at);
      if (!this.entries.has(above)) {
        if (!options?.recursive) fail("ENOENT", above);
        await this.promises.mkdir(above, { recursive: true });
      }
      this.entries.set(at, { kind: "dir", mtimeMs: Date.now() });
    },

    rmdir: async (path: string): Promise<void> => {
      const at = normalize(path);
      if (this.entries.get(at)?.kind !== "dir") fail("ENOENT", path);
      if ((await this.promises.readdir(at)).length) fail("ENOTEMPTY", path);
      this.entries.delete(at);
    },

    stat: async (path: string) => this.stat(path),
    lstat: async (path: string) => this.stat(path),
    readlink: async (path: string): Promise<never> => fail("ENOENT", path),
    symlink: async (_target: string, path: string): Promise<never> => fail("EPERM", path),
    chmod: async (): Promise<void> => {},
  };

  private stat(path: string) {
    const at = normalize(path);
    const entry = this.entries.get(at);
    if (!entry) fail("ENOENT", path);
    if (!this.inode.has(at)) this.inode.set(at, this.inode.size + 1);
    const isDir = entry.kind === "dir";
    return {
      type: isDir ? "dir" : "file",
      mode: isDir ? 0o40755 : 0o100644,
      size: isDir ? 0 : entry.data.byteLength,
      ino: this.inode.get(at)!,
      mtimeMs: entry.mtimeMs,
      ctimeMs: entry.mtimeMs,
      uid: 1,
      gid: 1,
      dev: 1,
      isFile: () => !isDir,
      isDirectory: () => isDir,
      isSymbolicLink: () => false,
    };
  }
}
