// Creates a site: a new repo in Cloudflare Artifacts whose first commit is the boilerplate (ADR 0002).
// The Artifacts binding can't write files, so the commit is built in memory and pushed over git,
// as in https://developers.cloudflare.com/artifacts/examples/isomorphic-git/
import git from "isomorphic-git";
import http from "isomorphic-git/http/web";
import { boilerplate } from "./boilerplate.ts";
import { MemoryFS } from "./memory-fs.ts";

// The parts of the Artifacts binding heyyy uses (https://developers.cloudflare.com/artifacts/api/workers-binding/).
export interface Artifacts {
  create(name: string, opts?: { description?: string; setDefaultBranch?: string }): Promise<{ name: string; remote: string; token: string }>;
  delete(name: string): Promise<boolean>;
}

export type Push = (args: { fs: MemoryFS; dir: string; url: string; token: string }) => Promise<void>;

export interface CreatedSite {
  name: string;
  remote: string;
  commit: string;
}

const DIR = "/site";
const NAME = /^[a-z0-9][a-z0-9-]{1,62}$/;

// Tests swap `push` so nothing goes over the network.
export const transport = { push: (args: Parameters<Push>[0]) => pushWithGit(args) };

export async function createSite(artifacts: Artifacts, name: string, title: string, push: Push = (args) => transport.push(args), about = ""): Promise<CreatedSite> {
  if (!NAME.test(name)) throw new Error("A site name is 2 to 63 lowercase letters, digits or dashes, starting with a letter or digit.");

  const created = await artifacts.create(name, { description: `heyyy site: ${title}`, setDefaultBranch: "main" });
  try {
    const fs = new MemoryFS();
    await git.init({ fs, dir: DIR, defaultBranch: "main" });
    for (const [path, contents] of Object.entries(boilerplate(name, title, about))) {
      await fs.promises.writeFile(`${DIR}/${path}`, contents);
      await git.add({ fs, dir: DIR, filepath: path });
    }
    const commit = await git.commit({
      fs,
      dir: DIR,
      message: "feat: start the site from heyyy's boilerplate",
      author: { name: "heyyy", email: "sites@heyyy.website" },
    });
    await push({ fs, dir: DIR, url: created.remote, token: created.token });
    return { name: created.name, remote: created.remote, commit };
  } catch (error) {
    // Never leave an empty repo behind: a site either has its first commit or doesn't exist.
    await artifacts.delete(name).catch(() => false);
    throw error;
  }
}

// Artifacts tokens look like `<secret>?expires=<unix seconds>`; git's Basic auth takes only the secret.
export function gitPassword(token: string): string {
  return token.split("?expires=")[0];
}

async function pushWithGit({ fs, dir, url, token }: Parameters<Push>[0]): Promise<void> {
  const password = gitPassword(token);
  const result = await git.push({ fs, http, dir, url, ref: "main", onAuth: () => ({ username: "x", password }) });
  if (!result.ok) throw new Error(`Push to ${url} failed: ${result.error ?? "unknown error"}`);
}
