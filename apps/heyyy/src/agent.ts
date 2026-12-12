// heyyy's agent (ADR 0022): answers one request by reading and editing one site's files, then checks the site before
// it counts as done. It runs anywhere the site's files are: the request Action gives it a folder on disk and the
// Workers AI API. The model sees eight tools, nine when the owner sent photos, and the paths they take are limited to
// the site's pages.
import type { Message, ToolCall } from "./change.ts";

// One turn of the model: ai.ts's workersBrain, or a script in tests.
export interface AgentBrain {
  next(messages: Message[], tools: readonly AgentTool[]): Promise<{ content: string | null; tool_calls: ToolCall[] }>;
}

// One site's folder. Paths are relative to it and already checked.
export interface SiteFiles {
  // Every file under `dir` ("" for the whole site), as paths relative to the site.
  list(dir: string): Promise<string[]>;
  // null when there's no such file.
  read(path: string): Promise<string | null>;
  write(path: string, contents: string): Promise<void>;
  // A photo the owner sent, placed by add_photo.
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

// Builds the site and runs its checks. `feedback` is written for the model, which fixes what it can.
export type SiteCheck = () => Promise<{ ok: true } | { ok: false; feedback: string }>;

// A photo the owner sent with the request (ADR 0023), numbered from 1 as they sent them, with its drafted alt text.
export interface SentPhoto {
  n: number;
  kind: "jpg" | "png" | "webp";
  alt: string;
  bytes: Uint8Array;
}

// Where add_photo put each photo. These files wait outside git until the owner makes the change live.
export interface Placed {
  photo: number;
  path: string;
}

export type AgentResult =
  | { kind: "done"; type: "feat" | "fix"; summary: string; message: string; changed: string[]; photos: Placed[] }
  | { kind: "cannot_do"; reason: string }
  | { kind: "error"; reason: string };

export const MAX_TURNS = 16;
const MAX_CHECKS = 3;
const WARN_AT = 4;
const MAX_READ = 20_000;
const MAX_FILE = 100_000;
const MAX_LISTED = 300;
const MAX_BRIEF = 6000;
const MAX_SUMMARY = 50;

// What a site's pages are made of: the only folders and files the agent may change. It may also read the site's
// notes (CLAUDE.md, GLOSSARY.md), never its tests, package.json or anything else.
const FOLDERS = ["content", "layouts", "assets", "static", "data", "i18n", "archetypes"];
const FILES = ["hugo.toml", "hugo.yaml"];
const READ_ONLY = ["CLAUDE.md", "GLOSSARY.md"];

export const TOOLS = [
  tool("list_files", "List the files in one folder of the site, like content/kindergarten. Leave dir empty for the whole site.", { dir: { type: "string" } }, []),
  tool("read_file", "Read one text file of the site.", { path: { type: "string" } }, ["path"]),
  tool("edit_file", "Change part of one file: find exact text and replace it. Use this for most changes. find must match exactly one place in the file; copy it from read_file, with a little text around it if needed. replace can be empty to remove the text.", { path: { type: "string" }, find: { type: "string" }, replace: { type: "string" } }, ["path", "find", "replace"]),
  tool("write_file", "Make a new file, or replace a whole file. Give the whole file. For a change to part of a file, use edit_file.", { path: { type: "string" }, contents: { type: "string" } }, ["path", "contents"]),
  tool("delete_file", "Delete one file, or a folder with everything in it, like a page and its images.", { path: { type: "string" } }, ["path"]),
  tool("rename_file", "Move or rename one file or folder.", { from: { type: "string" }, to: { type: "string" } }, ["from", "to"]),
  tool(
    "done",
    "Call this when the request is answered. heyyy then builds the site and checks it; if something fails, you'll be told what to fix.",
    {
      type: { type: "string", enum: ["feat", "fix"], description: "fix if it repairs something broken, otherwise feat." },
      summary: { type: "string", description: `What changed, for the site's history: lowercase start, at most ${MAX_SUMMARY} characters, no period, no "and". Like "add pbs kids to favorite websites".` },
      message: { type: "string", description: "One plain sentence for the owner saying what you changed." },
    },
    ["type", "summary", "message"],
  ),
  tool(
    "add_photo",
    "Put one of the photos the owner sent into the site, at a new path inside the page's folder that follows how the site already keeps its photos, like content/kindergarten/recess/images/recess/10.jpg. The path must end in the photo's own extension. Then show it on the page with edit_file, as Markdown with its alt text: ![alt text](images/recess/10.jpg), relative to the page's folder.",
    { photo: { type: "integer", description: "The photo's number, from 1." }, path: { type: "string" } },
    ["photo", "path"],
  ),
  tool("cannot_do", "Call this when the request can't or shouldn't be answered by changing the site's files. Say why in one plain sentence for the owner.", { reason: { type: "string" } }, ["reason"]),
] as const;

export type AgentTool = (typeof TOOLS)[number];
const PHOTO_PLACES = ["content", "static"];
const EXTENSIONS: Record<SentPhoto["kind"], RegExp> = { jpg: /\.jpe?g$/i, png: /\.png$/i, webp: /\.webp$/i };
const IMAGE = /\.(jpe?g|png|webp|gif|avif)$/i;

const SYSTEM = `You change a small website for its owner, who isn't technical. It's a Hugo site, and the tools read and change its files.
- Start from the file list below. Read only the files you need, make the smallest change that answers the request, then call done.
- You may change content/, layouts/, assets/, static/, data/, i18n/, archetypes/ and hugo.toml. Everything else, including the shared theme and the site's tests, is not yours to change. To change how the theme shows something, make a file of your own under layouts/ or assets/.
- Keep every page accessible (WCAG 2.1 AA): text contrast of at least 4.5:1, a text alternative for every image that carries information, one h1 per page (the page title is it), links that say where they go.
- Never make up facts, details, dates or quotes the owner didn't give. Write in their voice, with only what they said.
- If the request can't or shouldn't be answered by changing these files, or breaks the site's rules below, call cannot_do. Don't guess.
- No jargon in what you tell the owner.`;

export interface AgentOptions {
  files: SiteFiles;
  brain: AgentBrain;
  check: SiteCheck;
  // The owner's words, as asked.
  request: string;
  // The site's notes (its CLAUDE.md), which hold its rules.
  brief?: string;
  // Hears what the agent is doing, in words for the owner ("Reading your Favorite Websites page"). Never throws into the loop.
  onNote?: (note: string) => void | Promise<void>;
  // Photos the owner sent with the request (ADR 0023).
  photos?: SentPhoto[];
}

// What the agent's tools keep track of in one request.
interface Work {
  changed: Set<string>;
  // Files the agent only saw the start of: writing one whole would lose its end.
  cutOff: Set<string>;
  photos: SentPhoto[];
  // Path to photo number, for every photo add_photo placed.
  placed: Map<string, number>;
}

export async function answerRequest({ files, brain, check, request, brief, onNote, photos = [] }: AgentOptions): Promise<AgentResult> {
  const say = async (note: string) => {
    try {
      await onNote?.(note);
    } catch {
      // A note that couldn't be sent doesn't stop the change.
    }
  };
  await say("Reading your site");
  const work: Work = { changed: new Set(), cutOff: new Set(), photos, placed: new Map() };
  const { changed } = work;
  const tools = photos.length ? TOOLS : TOOLS.filter((t) => t.function.name !== "add_photo");
  let checks = 0;
  let toldUnplaced = false;
  const messages: Message[] = [
    { role: "system", content: brief ? `${SYSTEM}\n\nThe site's notes and rules:\n${brief.slice(0, MAX_BRIEF)}` : SYSTEM },
    // The file list up front, so the agent spends its turns on the change instead of looking around.
    { role: "user", content: `The site's files:\n${await listing(files, "")}\n\nThe owner's request, word for word:\n${request}${photoList(photos)}` },
  ];

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    let reply;
    try {
      reply = await brain.next(messages, tools);
    } catch (error) {
      console.error("AI failed", error instanceof Error ? error.message : "unknown error");
      return { kind: "error", reason: "heyyy's AI isn't answering just now." };
    }
    messages.push({ role: "assistant", content: reply.content ?? "", tool_calls: reply.tool_calls.length ? reply.tool_calls : undefined });
    if (reply.tool_calls.length === 0) {
      messages.push({ role: "user", content: "Use a tool: change the files, then call done, or call cannot_do." });
      continue;
    }

    for (const [index, call] of reply.tool_calls.entries()) {
      const args = parse(call.function.arguments);
      if (args === null) {
        messages.push({ role: "tool", tool_call_id: call.id, content: "Those arguments weren't valid JSON. Send the call again with valid JSON." });
        continue;
      }
      if (call.function.name === "cannot_do") return { kind: "cannot_do", reason: text(args.reason, 300) || "heyyy can't make that change." };
      if (call.function.name === "done") {
        if (changed.size === 0) return { kind: "cannot_do", reason: text(args.message, 300) || "heyyy didn't find anything to change." };
        // Once, a photo the owner sent that isn't on the site yet.
        const unplaced = photos.filter((photo) => ![...work.placed.values()].includes(photo.n));
        if (unplaced.length && !toldUnplaced) {
          toldUnplaced = true;
          messages.push({ role: "tool", tool_call_id: call.id, content: `Not done yet: ${unplaced.map((photo) => `photo ${photo.n}`).join(", ")} isn't on the site. Put it where the owner asked with add_photo and show it on the page, or call cannot_do if it doesn't fit.` });
          skip(messages, reply.tool_calls.slice(index + 1));
          break;
        }
        await say("Checking that your site works and everyone can read it");
        const verdict = await check();
        if (verdict.ok) return finished(args, work);
        checks++;
        if (checks >= MAX_CHECKS) return { kind: "error", reason: "heyyy couldn't make that change pass the site's checks." };
        await say("Fixing something the checks found");
        messages.push({ role: "tool", tool_call_id: call.id, content: `Not done yet: the site's checks failed. Fix this, then call done again.\n${verdict.feedback}` });
        skip(messages, reply.tool_calls.slice(index + 1));
        break;
      }
      const note = noteFor(call.function.name, args);
      if (note) await say(note);
      messages.push({ role: "tool", tool_call_id: call.id, content: await runTool(files, call.function.name, args, work) });
    }

    // Turns left, near the end, so it finishes instead of running out.
    const left = MAX_TURNS - turn;
    if (left > 0 && left <= WARN_AT) messages.push({ role: "user", content: `${left} ${left === 1 ? "turn" : "turns"} left. Finish the change and call done, or call cannot_do.` });
  }
  return { kind: "error", reason: "heyyy ran out of time on this request. Try asking for a smaller change." };
}

// What a page is called to its owner: "content/favorite-websites.md" is "Favorite Websites", and a folder's index.md
// is named for its folder. The owner never sees paths.
export function pageName(path: string): string {
  if (/^(hugo\.(toml|yaml)|data\/|i18n\/)/.test(path)) return "your site's settings";
  if (path.startsWith("layouts/")) return "how your pages are laid out";
  if (path.startsWith("assets/") || path.startsWith("static/")) return /\.(css|js)$/.test(path) ? "your site's look" : "a file for your site";
  if (IMAGE.test(path)) return "a photo";
  const parts = path.replace(/\.[a-z]+$/i, "").split("/").filter((part) => part !== "_index" && part !== "index" && part !== "content");
  const last = parts.at(-1);
  if (!last) return "your home page";
  const words = last.replace(/[-_]+/g, " ").trim();
  return `your ${words.replace(/\b[a-z]/g, (c) => c.toUpperCase())} page`;
}

// A note for the owner about one tool call, or null when it isn't worth saying (looking around).
export function noteFor(tool: string, args: Record<string, unknown>): string | null {
  const path = (value: unknown) => (typeof value === "string" ? pageName(value.replace(/^\.?\/+/, "")) : "your site");
  switch (tool) {
    case "read_file":
      return `Reading ${path(args.path)}`;
    case "edit_file":
      return `Changing ${path(args.path)}`;
    case "write_file":
      return `Writing ${path(args.path)}`;
    case "delete_file":
      return `Removing ${path(args.path)}`;
    case "rename_file":
      return `Moving ${path(args.from)}`;
    case "add_photo":
      // A page's photos sit in its folder: name the page, not the photo.
      return `Adding your photo to ${typeof args.path === "string" ? pageName(args.path.replace(/^\.?\/+/, "").replace(/\/images\/.*$/, "/index.md")) : "your site"}`;
    default:
      return null;
  }
}

// The done call's answer. The summary is cleaned so the commit check accepts it; a bad one falls back to the message.
function finished(args: Record<string, unknown>, work: Work): AgentResult {
  const message = text(args.message, 300) || "Changed your site.";
  const photos = [...work.placed].map(([path, photo]) => ({ photo, path })).sort((a, b) => a.photo - b.photo || a.path.localeCompare(b.path));
  return { kind: "done", type: args.type === "fix" ? "fix" : "feat", summary: cleanSummary(args.summary, message), message, changed: [...work.changed].sort(), photos };
}

// How a page links a photo: from its own folder ("images/recess/10.jpg"), or from the site's root for static/.
export function photoLink(path: string): string {
  if (path.startsWith("static/")) return `/${path.slice("static/".length)}`;
  const at = path.indexOf("/images/");
  return at >= 0 ? path.slice(at + 1) : path.split("/").at(-1)!;
}

// The photos the owner sent, for the agent's first message.
function photoList(photos: SentPhoto[]): string {
  if (!photos.length) return "";
  const lines = photos.map((photo) => `Photo ${photo.n} (.${photo.kind}): ${photo.alt || "no description yet: write one from the owner's words"}`);
  return `\n\nThe owner sent ${photos.length === 1 ? "1 photo" : `${photos.length} photos`} with it. Each has alt text drafted from what's in it; use it, or better words from the request:\n${lines.join("\n")}`;
}

export function cleanSummary(given: unknown, message: string): string {
  const tidy = (value: unknown) =>
    typeof value === "string"
      ? value
          .replace(/\s+/g, " ")
          .trim()
          .replace(/[.!]+$/, "")
          .replace(/^[a-z]+(\([a-z0-9-]+\))?: /i, "")
          // A name with "and" in it ("Show and Tell") stays whole: the commit check bans the word, so it becomes "+".
          .replace(/(?<=\b[A-Z][\w']*) and (?=[A-Z])/g, " + ")
      : "";
  const fits = (value: string) => value.length > 0 && value.length <= MAX_SUMMARY && !/\band\b|&/i.test(value);
  // The words before the first "and", cut at a space to fit.
  const shorten = (value: string) => {
    const before = value.split(/\s+(?:and|&)\s+/i)[0];
    if (before.length <= MAX_SUMMARY) return before;
    const cut = before.slice(0, MAX_SUMMARY + 1);
    return cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : MAX_SUMMARY);
  };
  // The agent's summary first, shortened if it must be; then the owner's message.
  const line = [tidy(given), tidy(message)].flatMap((value) => [value, shorten(value)]).find(fits);
  return line ? lower(line) : "change the site";
}

function lower(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

// Every tool call needs an answer, even the ones after a failed done that never ran.
function skip(messages: Message[], calls: ToolCall[]): void {
  for (const call of calls) messages.push({ role: "tool", tool_call_id: call.id, content: "Not run: fix the problems above first." });
}

// A path the agent may read, or change, or the reason it may not, with what to do instead.
export function sitePath(raw: unknown, mode: "read" | "change"): { path: string } | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Give a path, like content/favorite-websites.md." };
  const path = raw.trim().replace(/^\.?\/+/, "").replace(/\/+$/, "");
  if (path.split("/").some((part) => part === ".." || part === "" || part === ".")) return { error: `${raw} isn't inside the site. Use a path from the file list.` };
  const top = path.split("/")[0];
  const page = path.includes("/") ? FOLDERS.includes(top) : FOLDERS.includes(path) || FILES.includes(path);
  if (page) return { path };
  if (mode === "read" && READ_ONLY.includes(path)) return { path };
  return { error: `${top} isn't one of the site's pages, so it can't be ${mode === "read" ? "read" : "changed"}. You may change ${[...FOLDERS.map((f) => `${f}/`), ...FILES].join(", ")}.` };
}

async function listing(files: SiteFiles, dir: string): Promise<string> {
  const all = (await files.list(dir)).filter((path) => "path" in sitePath(path, "read")).sort();
  const lines = all.slice(0, MAX_LISTED);
  if (all.length > lines.length) lines.push(`(and ${all.length - lines.length} more: list a folder to see them)`);
  return lines.length ? lines.join("\n") : "(empty)";
}

// A tool that fails says so plainly, with what to do instead, so the agent can carry on.
async function runTool(files: SiteFiles, name: string, args: Record<string, unknown>, work: Work): Promise<string> {
  try {
    return await useTool(files, name, args, work);
  } catch (error) {
    console.error("Tool failed", name, error instanceof Error ? error.message : "unknown error");
    return "That didn't work. Check the path against the file list and try again.";
  }
}

async function useTool(files: SiteFiles, name: string, args: Record<string, unknown>, { changed, cutOff, photos, placed }: Work): Promise<string> {
  // A photo add_photo placed, or a folder holding one: those stay out of git until the change is live.
  const holdsPlaced = (path: string) => [...placed.keys()].some((at) => at === path || at.startsWith(`${path}/`));
  if (name === "list_files") {
    const dir = typeof args.dir === "string" && args.dir.trim() ? sitePath(args.dir, "read") : { path: "" };
    if ("error" in dir) return dir.error;
    return listing(files, dir.path);
  }
  if (name === "read_file") {
    const checked = sitePath(args.path, "read");
    if ("error" in checked) return checked.error;
    if (/\.(jpe?g|png|webp|gif|avif|ico|svg|pdf|woff2?)$/i.test(checked.path)) return "That's an image or other non-text file, so it can't be read. Its path is enough to use it in a page.";
    const contents = await files.read(checked.path);
    if (contents === null) return `There's no file at ${checked.path}. Use a path from the file list.`;
    if (contents.length <= MAX_READ) return contents;
    cutOff.add(checked.path);
    return `${contents.slice(0, MAX_READ)}\n(cut off: this file is longer. Use edit_file to change it; write_file would lose the rest.)`;
  }
  if (name === "edit_file") {
    const checked = sitePath(args.path, "change");
    if ("error" in checked) return checked.error;
    if (typeof args.find !== "string" || !args.find) return "Give the exact text to find, copied from read_file.";
    if (typeof args.replace !== "string") return "Give the text to put in its place (empty to remove it).";
    const contents = await files.read(checked.path);
    if (contents === null) return `There's no file at ${checked.path}. To make a new file, use write_file.`;
    const found = contents.split(args.find).length - 1;
    if (found === 0) return "That text isn't in the file. Read the file again and copy the text exactly, spaces and line breaks included.";
    if (found > 1) return `That text is in the file ${found} times. Include more of the text around it so it matches one place.`;
    // Sliced, not String.replace: the owner's words may contain $ patterns.
    const at = contents.indexOf(args.find);
    const edited = contents.slice(0, at) + args.replace + contents.slice(at + args.find.length);
    if (edited.length > MAX_FILE) return "That would make the file too big. Make a smaller change.";
    await files.write(checked.path, edited);
    changed.add(checked.path);
    return "Edited.";
  }
  if (name === "write_file") {
    const checked = sitePath(args.path, "change");
    if ("error" in checked) return checked.error;
    if (!checked.path.includes("/") && !FILES.includes(checked.path)) return "Give a file path inside a folder, like content/my-page.md.";
    if (typeof args.contents !== "string") return "Give the file's whole contents.";
    if (args.contents.length > MAX_FILE) return "That file is too big. Make a smaller one.";
    if (cutOff.has(checked.path)) return "You only saw the start of that file, so writing it whole would lose the rest. Use edit_file to change part of it.";
    await files.write(checked.path, args.contents);
    changed.add(checked.path);
    return "Saved.";
  }
  if (name === "delete_file") {
    const checked = movable(args.path);
    if ("error" in checked) return checked.error;
    if (!(await files.exists(checked.path))) return `There's nothing at ${checked.path}. Use a path from the file list.`;
    await files.remove(checked.path);
    changed.add(checked.path);
    for (const at of [...placed.keys()]) if (at === checked.path || at.startsWith(`${checked.path}/`)) placed.delete(at);
    return "Deleted.";
  }
  if (name === "rename_file") {
    const from = movable(args.from);
    if ("error" in from) return from.error;
    const to = movable(args.to);
    if ("error" in to) return to.error;
    if (from.path === to.path || to.path.startsWith(`${from.path}/`)) return "Give a different place to move it to.";
    if (!(await files.exists(from.path))) return `There's nothing at ${from.path}. Use a path from the file list.`;
    if (await files.exists(to.path)) return `Something is already at ${to.path}. Pick another name.`;
    if (holdsPlaced(from.path)) return "That holds a photo you just added. To put the photo somewhere else, use add_photo with the new path, then delete_file the old one.";
    await files.move(from.path, to.path);
    changed.add(from.path);
    changed.add(to.path);
    return "Moved.";
  }
  if (name === "add_photo") {
    const photo = photos.find((sent) => sent.n === args.photo);
    if (!photo) return photos.length ? `There's no photo ${String(args.photo)}. The owner sent photos 1 to ${photos.length}.` : "The owner didn't send any photos with this request.";
    const checked = movable(args.path);
    if ("error" in checked) return checked.error;
    if (!PHOTO_PLACES.includes(checked.path.split("/")[0])) return "Put photos in a page's folder under content/, like content/kindergarten/recess/images/recess/10.jpg.";
    if (!EXTENSIONS[photo.kind].test(checked.path)) return `Photo ${photo.n} is a .${photo.kind} file, so its path must end in .${photo.kind}.`;
    const there = await files.exists(checked.path);
    // Replacing a photo is fine (a swap); replacing a page or a folder isn't.
    if (there && (!IMAGE.test(checked.path) || (await files.list(checked.path)).some((path) => path !== checked.path))) return `Something that isn't a photo is already at ${checked.path}. Pick another name.`;
    await files.writeBytes(checked.path, photo.bytes);
    changed.add(checked.path);
    placed.set(checked.path, photo.n);
    return `Added photo ${photo.n} at ${checked.path}. Now show it on its page with edit_file: ![${photo.alt || "what the photo shows"}](${photoLink(checked.path)}).`;
  }
  return `There's no tool called ${name}. Use one of: ${TOOLS.map((t) => t.function.name).join(", ")}.`;
}

// A path the agent may delete or move: one inside a site folder. The folders themselves and the settings stay.
function movable(raw: unknown): { path: string } | { error: string } {
  const checked = sitePath(raw, "change");
  if ("error" in checked) return checked;
  if (!checked.path.includes("/")) return { error: `${checked.path} can't be deleted or moved, but the files inside it can.` };
  return checked;
}

function tool(name: string, description: string, properties: Record<string, Record<string, unknown>>, required: string[]) {
  return { type: "function" as const, function: { name, description, parameters: { type: "object" as const, properties, required } } };
}

function parse(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}
