// Stand-ins for Cloudflare bindings in tests.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { Database, Mailer } from "../src/auth.ts";
import type { SiteRepos } from "../src/build.ts";
import type { Env } from "../src/index.ts";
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
export function testEnv(parts: Partial<Omit<Env, "ARTIFACTS">> & { ARTIFACTS?: Artifacts & Partial<SiteRepos> } = {}): Env {
  return {
    GITHUB_CLIENT_ID: "",
    GITHUB_CLIENT_SECRET: "",
    GITHUB_APP_SLUG: "",
    DB: testDatabase(),
    EMAIL: testMailer().mailer,
    SANDBOX: {} as Env["SANDBOX"],
    ...parts,
    ARTIFACTS: { ...unusedRepos, ...unusedArtifacts, ...parts.ARTIFACTS },
  };
}
