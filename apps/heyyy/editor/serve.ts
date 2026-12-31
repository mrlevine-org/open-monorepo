// Shows one site from this computer with every word tappable (#1133), and saves each change into the site's own files.
//   node apps/heyyy/editor/serve.ts <the site's folder>
// It prints a private link. The link's key is made new each time, and nothing answers without it, so the server can be
// reached from anywhere through a tunnel. Nothing here publishes: changes stay in the working folder.
import { spawn } from "node:child_process";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { buildSync } from "esbuild";
import { added, type Adds, type Block, type Change, change, find, hash, LOOK, mark, moved, opposite, place, type Range, readSummary, removal, scan, siblings, writeSummary } from "./blocks.ts";
import { type Fields, No, read as readPart, write as writePart } from "./parts.ts";
import { reshape, type TableAct } from "./tables.ts";
import { refusal } from "./words.ts";

const PORT = Number(process.env.PORT ?? 1314);
const HUGO = PORT + 1000;
const MOST = 100_000;
const MOST_PICTURE = 12_000_000;
const site = resolve(process.argv[2] ?? ".");
const content = join(site, "content");
if (!existsSync(content)) throw new Error(`${site} has no content folder. Give a site's folder, like sites/mrlevine.`);

// Hugo builds a copy of the pages with the editor's comments in them. The real files never get one.
const copy = realpathSync(mkdtempSync(join(tmpdir(), "tap-to-edit-")));
const pages = () => (readdirSync(content, { recursive: true }) as string[]).filter((file) => file.endsWith(".md"));
function refreshCopy(file: string) {
  const to = join(copy, file);
  if (!existsSync(join(content, file))) return rmSync(to, { force: true, recursive: true });
  if (statSync(join(content, file)).isDirectory()) return;
  mkdirSync(dirname(to), { recursive: true });
  if (!file.endsWith(".md")) return cpSync(join(content, file), to);
  const marked = mark(readFileSync(join(content, file), "utf8"), file);
  if (existsSync(to) && readFileSync(to, "utf8") === marked) return;
  writeFileSync(to, marked);
  return marked;
}
cpSync(content, copy, { recursive: true });
pages().forEach(refreshCopy);
const address = (file: string) => `/${file.replace(/(_?index)?\.md$/, "").replace(/\/$/, "")}/`.replace("//", "/");
let saves: Promise<unknown> = Promise.resolve();
// When several pages change in one build, Hugo can show one's old words cut up by its new ones (seen in 0.166), and it
// stays that way. So changes from outside wait their turn, behind the page's own saves, and each gets its own build.
const outside = (file: string) => {
  saves = saves.then(async () => {
    try {
      if (refreshCopy(file)) await built(address(file), hash(readFileSync(join(content, file), "utf8")), 3000);
    } catch {
      // The file is mid-change; its next event brings it up to date.
    }
  });
};
// Each folder is watched, not each file: a save swaps the file for a new one, and on Linux a watch stays with the old one.
const watched = new Set<string>();
function watchFolder(folder: string) {
  if (watched.has(folder)) return;
  watched.add(folder);
  watch(join(content, folder), (_, name) => {
    if (!name || name.endsWith(".saving")) return;
    const file = join(folder, name);
    if (!statSync(join(content, file), { throwIfNoEntry: false })?.isDirectory()) {
      watched.delete(file); // a folder that's gone, so it's watched again if it comes back
      return outside(file);
    }
    watchFolder(file);
    for (const inside of readdirSync(join(content, file))) outside(join(file, inside));
  }).on("error", () => watched.delete(folder));
}
watchFolder("");
for (const entry of readdirSync(content, { recursive: true }) as string[]) if (statSync(join(content, entry)).isDirectory()) watchFolder(entry);

const origin = `http://127.0.0.1:${HUGO}`;
const hugo = spawn(
  "hugo",
  ["server", "--source", site, "--contentDir", copy, "--bind", "127.0.0.1", "--port", String(HUGO), "--baseURL", `${origin}/`, "--disableLiveReload", "--disableFastRender", "--renderToMemory"],
  { stdio: ["ignore", "ignore", "inherit"] },
);
const stop = () => {
  hugo.kill();
  rmSync(copy, { recursive: true, force: true });
  process.exit();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
hugo.on("exit", stop);

const here = import.meta.dirname;
const script = buildSync({ entryPoints: [join(here, "client.ts")], bundle: true, minify: true, format: "iife", target: "safari16", write: false }).outputFiles[0].text;
const style = readFileSync(join(here, "client.css"), "utf8");
const extras = `<style>${style}</style><script src="/_edit/client.js" defer></script>`;

// A restart can keep the last key, so links already open keep working.
const key = process.env.TAP_TO_EDIT_KEY ?? randomBytes(24).toString("base64url");
if (!/^[\w-]{32,}$/.test(key)) throw new Error("TAP_TO_EDIT_KEY is too short to be safe.");
const same = (given: string, wanted: string) => given.length === wanted.length && timingSafeEqual(Buffer.from(given), Buffer.from(wanted));
const matches = (given: string | undefined) => !!given && same(given, key);
// The page keeps what would undo each change, and what was copied. They're signed, so a page can only put back what this
// server took out, and only as what it was.
interface Copied {
  kind: string;
  text: string;
}
const sign = (what: string, text: string) => createHmac("sha256", key).update(`${what}:${text}`).digest("hex");
const seal = (what: "undo" | "copy", one: Change | Copied) => sign(what, JSON.stringify(one)) + JSON.stringify(one);
const unseal = <T>(what: "undo" | "copy", sealed: unknown) =>
  typeof sealed === "string" && same(sealed.slice(0, 64), sign(what, sealed.slice(64))) ? (JSON.parse(sealed.slice(64)) as T) : null;
const cookie = (request: IncomingMessage) => request.headers.cookie?.match(/(?:^|; )tap-to-edit=([\w-]+)/)?.[1];

function answer(response: ServerResponse, status: number, body: string | Buffer, type = "application/json") {
  response.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer" }).end(body);
}

async function read(request: IncomingMessage, most: number) {
  let body = "";
  for await (const chunk of request) if ((body += chunk).length > most) throw new Error("That's too long to save at once.");
  return JSON.parse(body) as Record<string, unknown>;
}

// Waits until Hugo shows this version of the page. false when it can't build it.
async function built(page: string, version: string, most = 10_000) {
  for (const end = Date.now() + most; Date.now() < end; ) {
    const shown = await fetch(origin + page).catch(() => null);
    if (shown?.ok && (await shown.text()).includes(`<!--edit-version:${version}-->`)) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}

function write(file: string, source: string) {
  const path = join(content, file);
  writeFileSync(`${path}.saving`, source);
  renameSync(`${path}.saving`, path);
  refreshCopy(file);
}

type Answer = [number, object];
const GONE: Answer = [409, { error: "These words changed since you opened the page. Reload to see them, then paste yours back in." }];

// Puts one change in the file, and answers with what would undo it and the name of the block it's in now.
// `aim` is how far into the change that block is.
async function make(one: Change, page: string, aim = one.to.match(/^\n*/)![0].length): Promise<Answer> {
  const before = readFileSync(join(content, one.file), "utf8");
  const at = place(before, one);
  if (at === -1) return GONE;
  const after = before.slice(0, at) + one.to + before.slice(at + one.from.length);
  if (after === before) return [422, { error: "Nothing to change." }];
  write(one.file, after);
  if (await built(page, hash(after))) {
    const from = at + aim;
    const line = after.lastIndexOf("\n", from - 1) + 1;
    const all = scan(after).sort((a, b) => a.start - b.start);
    const now = all.findLast(({ start }) => start === from) ?? all.find(({ start }) => start >= line) ?? all.at(-1);
    const id = `${one.file}#${now?.id}`;
    if (one.to) follow(one.file, after, id);
    return [200, { id, back: seal("undo", opposite(one)), gone: !one.to, whole: !!one.whole }];
  }
  // Hugo couldn't build it: put the old words back, unless something else has changed the file since.
  if (readFileSync(join(content, one.file), "utf8") === after) write(one.file, before);
  return [422, { error: "The page wouldn't build like this, so it's back how it was." }];
}

const kindOf = ({ kind }: Block) => (kind === "heading" ? "question" : kind);
// What the page can do to one block. Each is one change to one file.
async function act(asked: Record<string, unknown>): Promise<Answer> {
  const { file, id, page } = asked;
  if (typeof page !== "string" || !page.startsWith("/")) return [400, { error: "That was missing something." }];
  if (asked.do === "undo") {
    const one = unseal<Change>("undo", asked.back);
    return one && pages().includes(one.file) ? make(one, page) : GONE;
  }
  if (typeof file !== "string" || typeof id !== "string") return [400, { error: "That was missing something." }];
  if (!pages().includes(file)) return [404, { error: "That page isn't here any more." }];
  const source = readFileSync(join(content, file), "utf8");
  const blocks = scan(source);
  const block = find(source, id);
  if (!block) return GONE;
  const put = ({ start, end }: Range, to: string, aim?: number) => make(change(file, source, start, end, to, !["words", "fields"].includes(String(asked.do))), page, aim);
  const no = (error: string): Answer => [422, { error }];
  const fields = (asked.fields ?? {}) as Fields;
  switch (asked.do) {
    case "words": {
      // A question is bold already, so bold typed or pasted into one goes.
      const text = block.kind === "heading" ? String(asked.text).replaceAll("**", "") : String(asked.text);
      const why = refusal(block.kind, text);
      return why ? no(why) : put(block, block.kind === "summary" ? writeSummary(text) : text);
    }
    case "fields": {
      const part = readPart(block.kind, block.text);
      return part ? put(block, writePart(part.form, fields, block.text)) : no("This one can't be changed here yet.");
    }
    case "table": {
      const table = block.cell && blocks[block.cell.table];
      if (!table) return no("That isn't in a table.");
      const done = reshape(table.text, asked.act as TableAct, block.cell!.row, block.cell!.column);
      return "no" in done ? no(done.no) : put(table, done.text);
    }
    case "delete": {
      const range = removal(source, block);
      return range ? put(range, "") : no("This one can't be deleted.");
    }
    case "move": {
      const range = moved(source, blocks, block, asked.by === -1 ? -1 : 1);
      return range ? put(range, range.to, asked.by === -1 ? 0 : range.to.length - (block.unit.end - block.unit.start)) : no("There's nowhere to move it.");
    }
    case "add": {
      const pasted = asked.copied === undefined ? null : unseal<Copied>("copy", asked.copied);
      if (asked.copied !== undefined && !pasted) return no("That copy is too old. Copy it again.");
      const form = pasted?.kind ?? String(asked.form);
      const look = asked.where === "look" && block.look;
      const allowed: string[] = look ? LOOK : block.adds;
      // The steps that repeat have forms of their own, and only go in a path.
      const wanted = allowed.includes("step") && !["paragraph", "list", "heading", "question", "image", "table", "code", "video", "term", "figure"].includes(form) ? "step" : form;
      const fits = allowed.includes(wanted) || (wanted === "question" && allowed.includes("heading")) || (wanted === "figure" && allowed.includes("image"));
      if (!fits) return no("That doesn't go here.");
      const text = pasted?.text ?? writePart(form, fields);
      const range = added(source, block, text, look ? "look" : asked.where === "before" && block.first ? "before" : "");
      return put(range, range.to);
    }
  }
  return no("This editor doesn't know how to do that.");
}

// What's on the clipboard after Copy: all of a block, with its kind.
function copied({ file, id }: Record<string, unknown>): Answer {
  if (typeof file !== "string" || typeof id !== "string" || !pages().includes(file)) return GONE;
  const source = readFileSync(join(content, file), "utf8");
  const block = find(source, id);
  if (!block || !removal(source, block)) return block ? [422, { error: "This one can't be copied." }] : GONE;
  return [200, { kind: kindOf(block), copied: seal("copy", { kind: kindOf(block), text: source.slice(block.unit.start, block.unit.end) }) }];
}

// Saves a picture in the site's own images, named after what it shows. Never over another one.
function picture({ name, data }: Record<string, unknown>): Answer {
  const bytes = Buffer.from(String(data), "base64");
  const type = bytes.subarray(0, 3).toString("hex") === "ffd8ff" ? "jpg" : bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "png" : null;
  if (!type) return [422, { error: "That isn't a picture this can use." }];
  const words = String(name).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").split("-").slice(0, 6).join("-") || "picture";
  const folder = join(site, "static/images");
  mkdirSync(folder, { recursive: true });
  let file = `${words}.${type}`;
  for (let n = 2; existsSync(join(folder, file)); n++) {
    if (readFileSync(join(folder, file)).equals(bytes)) return [200, { file: `/images/${file}` }];
    file = `${words}-${n}.${type}`;
  }
  writeFileSync(join(folder, file), bytes);
  return [200, { file: `/images/${file}` }];
}

// What the forms offer: the site's own words, pages, games and videos.
function choices() {
  const words: { title: string; url: string }[] = [];
  const links: { title: string; url: string }[] = [];
  const games: { title: string; value: string }[] = [];
  const videos = new Map<string, string>();
  for (const file of pages()) {
    const source = readFileSync(join(content, file), "utf8");
    const front = source.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
    const title = readSummary(front.match(/^title:[ \t]*(.*?)[ \t]*$/m)?.[1] ?? "");
    for (const [, name, quoted, ticked] of source.matchAll(/\{\{<\s*video\s+name="([\w-]+)"\s+title=(?:"([^"]*)"|`([^`]*)`)/g)) videos.set(name, quoted ?? ticked);
    if (!title || /^draft:\s*true/m.test(front)) continue;
    const url = address(file);
    (url.startsWith("/glossary/") && url !== "/glossary/" ? words : links).push({ title, url });
    const levels = file.startsWith("games/") && front.match(/^levels:\s*\[(.*)\]/m)?.[1];
    if (levels) for (const level of levels.split(",").map((each) => each.trim().replace(/["']/g, ""))) games.push({ title: `${title}: ${level.replaceAll("-", " ")}`, value: `${basename(file, ".md")}/${level}` });
  }
  const sorted = <T extends { title: string }>(all: T[]) => all.sort((a, b) => a.title.localeCompare(b.title));
  return { words: sorted(words), links: sorted(links), games, videos: sorted([...videos].map(([value, title]) => ({ title, value }))) };
}

// Notes for Claude, on a block. They stay on this computer, outside the site, so they're never published.
interface Note {
  file: string;
  id: string;
  about: string;
  note: string;
  at: string;
}
const NOTES = join(process.env.TAP_TO_EDIT_NOTES ?? join(homedir(), ".tap-to-edit"), `${basename(site)}.json`);
const notes = () => (existsSync(NOTES) ? (JSON.parse(readFileSync(NOTES, "utf8")) as Note[]) : []);
function keepNotes(all: Note[]) {
  mkdirSync(dirname(NOTES), { recursive: true });
  writeFileSync(NOTES, `${JSON.stringify(all, null, 2)}\n`);
}
function takeNote({ file, id, note }: Record<string, unknown>): Answer {
  if (typeof file !== "string" || typeof id !== "string" || !pages().includes(file)) return GONE;
  const block = find(readFileSync(join(content, file), "utf8"), id);
  if (!block) return GONE;
  const others = notes().filter((each) => each.file !== file || each.id !== block.id);
  const text = String(note ?? "").trim();
  keepNotes(text ? [...others, { file, id: block.id, about: block.text.slice(0, 200), note: text, at: new Date().toISOString() }] : others);
  return [200, {}];
}
// Keeps a page's notes on their blocks after a change renames them.
function follow(file: string, source: string, changed: string) {
  const all = notes();
  if (!all.some((each) => each.file === file)) return;
  keepNotes(all.map((each) => (each.file === file ? { ...each, id: find(source, each.id)?.id ?? (each.id.split(":")[0] === changed.slice(file.length + 1).split(":")[0] ? changed.slice(file.length + 1) : each.id) } : each)));
}

function describe(file: string) {
  const source = readFileSync(join(content, file), "utf8");
  const blocks = scan(source);
  const mine = notes().filter((each) => each.file === file).map(({ id, note }) => ({ id: find(source, id)?.id, note }));
  return {
    days: Number(source.match(/^days:\s*(\d+)/m)?.[1] ?? 1),
    blocks: blocks.map((block) => {
      const all = siblings(blocks, block);
      const here = all.findIndex(({ id }) => id === block.id);
      const { id, kind, text, adds, look, first, cell } = block;
      return {
        id,
        kind,
        text: kind === "summary" ? readSummary(text) : text,
        stays: !removal(source, block),
        adds: adds as Adds[],
        look,
        first,
        cell,
        up: here > 0,
        down: here !== -1 && here < all.length - 1,
        part: readPart(kind, text),
        note: mine.find((each) => each.id === id)?.note,
      };
    }),
  };
}
export type Described = ReturnType<typeof describe>;
export type Choices = ReturnType<typeof choices>;

createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", "http://editor");
    if (url.pathname === "/_edit/in" && matches(url.searchParams.get("key") ?? undefined)) {
      const to = url.searchParams.get("to") ?? "/";
      const secure = request.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
      response.writeHead(302, { location: /^\/(?![/\\])/.test(to) ? to : "/", "set-cookie": `tap-to-edit=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`, "referrer-policy": "no-referrer", "cache-control": "no-store" }).end();
      return;
    }
    if (!matches(cookie(request))) return answer(response, 404, "Not found", "text/plain");
    if (url.pathname === "/_edit/client.js") return answer(response, 200, script, "text/javascript");
    if (url.pathname === "/_edit/blocks") {
      const file = url.searchParams.get("file") ?? "";
      if (!pages().includes(file)) return answer(response, 404, "{}");
      return answer(response, 200, JSON.stringify(describe(file)));
    }
    if (url.pathname === "/_edit/choices") return answer(response, 200, JSON.stringify(choices()));
    const work = ({ "/_edit/act": act, "/_edit/copy": copied, "/_edit/picture": picture, "/_edit/note": takeNote } as Record<string, (asked: Record<string, unknown>) => Answer | Promise<Answer>>)[url.pathname];
    if (work) {
      // Only this page's own script: another site can't send JSON here, or the cookie with it.
      if (request.method !== "POST" || !request.headers["content-type"]?.startsWith("application/json")) return answer(response, 405, "{}");
      const asked = await read(request, work === picture ? MOST_PICTURE : MOST);
      const done = saves.then(async () => {
        try {
          return await work(asked);
        } catch (error) {
          if (error instanceof No) return [422, { error: error.message }] as Answer;
          throw error;
        }
      });
      saves = done.catch(() => {});
      const [status, body] = await done;
      return answer(response, status, JSON.stringify(body));
    }
    if (request.method !== "GET" && request.method !== "HEAD") return answer(response, 405, "{}");
    const shown = await fetch(origin + url.pathname + url.search, { redirect: "manual" });
    const type = shown.headers.get("content-type") ?? "application/octet-stream";
    const moved = shown.headers.get("location");
    if (moved) return void response.writeHead(shown.status, { location: moved.replace(origin, "") }).end();
    if (!/html|json|xml/.test(type)) return answer(response, shown.status, Buffer.from(await shown.arrayBuffer()), type);
    let text = (await shown.text()).replaceAll(origin, "");
    if (type.includes("html")) text = text.replace("</body>", `${extras}</body>`);
    answer(response, shown.status, text, type);
  } catch (error) {
    answer(response, 500, JSON.stringify({ error: (error as Error).message }));
  }
}).listen(PORT, process.env.HOST ?? "127.0.0.1", () => console.log(`Ready: http://${process.env.HOST ?? "127.0.0.1"}:${PORT}/_edit/in?key=${key}`));
