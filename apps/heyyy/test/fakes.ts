// Stand-ins for Cloudflare bindings in tests.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { Database, Mailer } from "../src/auth.ts";
import type { SiteRepos } from "../src/build.ts";
import type { SiteStore } from "../src/publish.ts";
import type { SiteFiles } from "../src/serve.ts";
import { runRequest, type Env } from "../src/index.ts";
import type { Artifacts } from "../src/sites.ts";

// A D1-shaped database on Node's built-in SQLite, with heyyy's real migrations applied.
export function testDatabase(): Database {
  const sqlite = new DatabaseSync(":memory:");
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(dir, file), "utf8"));
  }
  return {
    prepare(sql) {
      return {
        bind(...values) {
          const statement = sqlite.prepare(sql);
          const args = values as (string | number | null)[];
          return {
            async first<T>() {
              return (statement.get(...args) as T | undefined) ?? null;
            },
            async all<T>() {
              return { results: statement.all(...args) as T[] };
            },
            async run() {
              return { meta: { changes: Number(statement.run(...args).changes) } };
            },
          };
        },
      };
    },
  };
}

// Catches sent emails instead of sending them.
export function testMailer() {
  const sent: Parameters<Mailer["send"]>[0][] = [];
  const mailer: Mailer = {
    async send(message) {
      sent.push(message);
      return { messageId: `test-${sent.length}` };
    },
  };
  return { mailer, sent };
}

export const unusedArtifacts: Artifacts = {
  create: async () => {
    throw new Error("unused");
  },
  delete: async () => false,
};

export const unusedRepos: SiteRepos = {
  get: async () => {
    throw new Error("unused");
  },
};

// A whole Worker env of stand-ins; pass only the parts a test cares about.
// Requests run straight away instead of in a background Workflow, so a test sees them finished.
export function testEnv(parts: Partial<Omit<Env, "ARTIFACTS">> & { ARTIFACTS?: Artifacts & Partial<SiteRepos> } = {}): Env {
  const env: Env = {
    DB: testDatabase(),
    SIGN_IN_KEY: "test-sign-in-key",
    EMAIL: testMailer().mailer,
    AI: { run: async () => { throw new Error("unused"); } },
    SANDBOX: {} as Env["SANDBOX"],
    SITES: {} as Env["SITES"],
    REQUESTS: { create: async ({ id }) => runRequest(env, id) },
    ...parts,
    ARTIFACTS: { ...unusedRepos, ...unusedArtifacts, ...parts.ARTIFACTS },
  };
  return env;
}

// An R2-shaped store in memory. `failOn` makes uploads of matching keys fail, like a dropped connection.
export function memoryStore(failOn?: RegExp) {
  const objects = new Map<string, { text: string; contentType: string }>();
  const store: SiteStore & SiteFiles = {
    async getFile(key) {
      const object = objects.get(key);
      if (!object) return null;
      return { body: new Response(object.text).body!, contentType: object.contentType, etag: `"${object.text.length}"` };
    },
    async put(key, body, _size, contentType) {
      if (failOn?.test(key)) throw new Error(`upload failed: ${key}`);
      const text = typeof body === "string" ? body : await new Response(body).text();
      objects.set(key, { text, contentType });
    },
    async getText(key) {
      return objects.get(key)?.text ?? null;
    },
    async list(prefix) {
      return [...objects.keys()].filter((key) => key.startsWith(prefix));
    },
    async delete(keys) {
      for (const key of keys) objects.delete(key);
    },
  };
  return { store, objects };
}

// A built file's body, as the build container would stream it.
export function streamOf(text: string): { body: ReadableStream<Uint8Array>; size: number } {
  const bytes = new TextEncoder().encode(text);
  return { body: new Response(bytes).body!, size: bytes.length };
}
