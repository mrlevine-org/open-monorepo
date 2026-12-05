// Answers a request: the AI reads and edits the site's files in the Sandbox, and heyyy commits and pushes them (#130, ADRs 0008 and 0009).
// The model only ever sees eight tools, and the paths they accept are limited to what ADR 0006 lets heyyy change.
import { OUTPUT, runHugo, type BuildBox, type SiteRepos } from "./build.ts";
import { ideasSection, upNextSection, withSection } from "./brief.ts";
import { checkSite, type CheckResult } from "./check.ts";
import { cleanOptions, type Option } from "./click-quiz.ts";
import { gitPassword } from "./sites.ts";

// A build container that can also change files and push, the way a change needs.
export interface EditBox extends BuildBox {
  write(path: string, contents: string): Promise<void>;
  push(remote: string, password: string, dir: string): Promise<void>;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

// One turn of the model. The real one is ai.ts; tests script it.
export interface Brain {
  next(messages: Message[], tools: typeof TOOLS): Promise<{ content: string | null; tool_calls: ToolCall[] }>;
}

export type ChangeResult =
  | { ok: true; name: string; summary: string; commit: string; subject: string; files: string[]; ideas: Option[] | null }
  | { ok: false; name: string; kind: "miss" | "error"; reason: string };

export const MAX_REQUEST = 1000;
const SOURCE = "/workspace/site";
const TOKEN_TTL_SECONDS = 300;
const MAX_TURNS = 16;
const MAX_CHECKS = 3;
const MAX_FILE = 100_000;
const MAX_READ = 20_000;
const MAX_LISTED_FILES = 300;
const MAX_EDITABLE = 500_000;

export const TOOLS = [
  tool("list_files", "List the files in a folder of the site, like content or layouts. Leave dir empty for the top.", { dir: { type: "string" } }, []),
  tool("read_file", "Read one text file of the site.", { path: { type: "string" } }, ["path"]),
  tool("edit_file", "Change part of one file of the site: find exact text and replace it. Use this for small changes like a typo, a link or a color. find must match exactly one place in the file; include a little text around it if needed. replace can be empty to remove the text.", { path: { type: "string" }, find: { type: "string" }, replace: { type: "string" } }, ["path", "find", "replace"]),
  tool("write_file", "Replace one file of the site with new contents, or make a new file. Give the whole file. For a small change to an existing file, use edit_file instead.", { path: { type: "string" }, contents: { type: "string" } }, ["path", "contents"]),
  tool("delete_file", "Delete one file of the site, or a whole folder with everything in it, like a page and its images. It can be undone, so don't ask first.", { path: { type: "string" } }, ["path"]),
  tool("rename_file", "Move or rename one file or folder of the site. Use it to rename a page or move it to another folder.", { from: { type: "string" }, to: { type: "string" } }, ["from", "to"]),
  tool(
    "done",
    "Call this when the request is answered. summary: one plain sentence for the owner saying what you changed. commit: one line for the site's history, like \"feat: add opening hours to the home page\": feat for something new, fix for something wrong made right, style for a change to the look only, then a lowercase summary with no period, 72 characters at most.",
    {
      summary: { type: "string" },
      commit: { type: "string" },
      ideas: {
        type: "array",
        description: "The next 3 useful changes for this site, given its brief and what you just did.",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "A request the owner could send, 2 to 8 words, like \"Add an About page\"." },
            description: { type: "string", description: "One short plain sentence saying why it would help." },
            recommended: { type: "boolean", description: "True for the single most useful one." },
          },
          required: ["label", "description", "recommended"],
        },
      },
    },
    ["summary", "commit", "ideas"],
  ),
  tool("cannot_do", "Call this when the request can't be answered with the site's files. Say plainly, in one sentence, what heyyy can't do yet.", { reason: { type: "string" } }, ["reason"]),
] as const;

function tool(name: string, description: string, properties: Record<string, Record<string, unknown>>, required: string[]) {
  return { type: "function" as const, function: { name, description, parameters: { type: "object" as const, properties, required } } };
}

const SYSTEM = `You change a small website for its owner. The site is a Hugo site; its files are in your tools.
- Look at the files you need, make the smallest change that answers the request, then call done. To change part of a file, use edit_file. To remove a page, delete its file (and its image folder, if it has one); to rename or move one, use rename_file. Deleting is safe because the owner can undo it.
- The brief's "How to work here" says where things are in this site.
- You may only change content/, layouts/, assets/, static/, data/, i18n/, archetypes/, hugo.yaml or hugo.toml, and the brief. You may read _vendor/ (the theme) to see how pages are built, but never change it, go.mod, go.sum or anything under .git. To change part of the theme, copy its file to the same path under layouts/ or assets/ and change the copy.
- Keep every page accessible (WCAG 2.1 AA): text contrast of at least 4.5:1, a text alternative for every image, one h1 per page, a lang attribute, links that say where they go.
- When you call done, heyyy builds the site and checks every page. If a page fails, you'll get the problems to fix before it counts as done.
- If the request can't be answered by changing these files, call cannot_do with one plain sentence. Don't guess.
- A form (contact, order, booking) posts to /api/form on the site itself: <form method="post" action="/api/form"> with a label for every field, a name on every input (the name is its label in the email), and a hidden-from-people text field named website that stays empty. Add a hidden input named _thanks with the path of a thank-you page (like /thanks/) if the site has one. heyyy emails every field to the owner; never put an email address in the form.
- Never make up facts the owner didn't give, like an address, phone number, email, prices or opening hours. Leave them out.
- Write for a non-technical owner: no jargon in done or cannot_do.
- The site's brief is AGENTS.md at the top. Follow its Rules. When your change alters what the site is, or the owner says always, never or from now on, update About or Rules in AGENTS.md in the same change. An ordinary request never becomes a rule.
- In done, give 3 ideas for what to change next, fitting the brief. Only ideas heyyy can do by changing the site's words and look: no photos, payments or logins yet, and nothing that needs facts the owner hasn't given. heyyy writes them into AGENTS.md's Ideas section, so leave that section alone.`;

const MAX_BRIEF = 6000;

// What a site's pages are made of (#203): the only files the AI may read or change. A ported site also carries its own
// Worker (worker/), wrangler.jsonc (domains and routes), package.json and .claude/, which no request may touch.
const SITE_FOLDERS = ["content", "layouts", "assets", "static", "data", "i18n", "archetypes"];
const SITE_FILES = ["hugo.yaml", "hugo.toml", "AGENTS.md", "CLAUDE.md"];

export function isSitePath(path: string): boolean {
  const [top] = path.split("/");
  return path.includes("/") ? SITE_FOLDERS.includes(top) : SITE_FILES.includes(path) || SITE_FOLDERS.includes(path);
}

// A path inside the site that heyyy may change, or the reason it may not. For "read", the theme in _vendor/ is
// allowed too (#206): the AI looks there to see how a page is built, then overrides it under layouts/ or assets/.
export function safePath(raw: unknown, mode: "change" | "read" = "change"): { path: string } | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Give a path." };
  if (raw.trim().startsWith("/")) return { error: "That path isn't inside the site." };
  const path = raw.trim().replace(/^\.\//, "");
  if (path.split("/").some((part) => part === ".." || part === "")) return { error: "That path isn't inside the site." };
  const top = path.split("/")[0];
  if (top === ".git" || (top === "_vendor" && mode === "change") || path === "go.mod" || path === "go.sum") return { error: `${top === path ? path : top} can't be changed by heyyy.` };
  if (!isSitePath(path) && top !== "_vendor") return { error: `${top} isn't part of the site's pages, so heyyy can't change it.` };
  return { path };
}

// `progress` hears when the AI starts changing files and each time heyyy checks them, for the waiting page (#162).
export async function makeChange(
  repos: SiteRepos,
  box: EditBox,
  brain: Brain,
  name: string,
  request: string,
  progress: (step: "changing" | "checking") => Promise<void> = async () => {},
  // A part of a split request (#175): `asked` is the owner's whole request, for the commit; `ideas` is false
  // for every part but the last, so the brief's ideas are written once. `upNext` is the whole Up next list to
  // keep in the brief when the change commits (#176); leave it out to keep the list as it is.
  options: { asked?: string; ideas?: boolean; upNext?: string[] } = {},
): Promise<ChangeResult> {
  const asked = options.asked ?? request;
  const keepIdeas = options.ideas ?? true;
  const repo = await repos.get(name);
  const { remote } = await repo.info();
  const { plaintext } = await repo.createToken("write", TOKEN_TTL_SECONDS);
  const password = gitPassword(plaintext);

  await box.run(["rm", "-rf", SOURCE], "/workspace");
  try {
    await box.clone(remote, password, SOURCE);
  } catch {
    return { ok: false, name, kind: "error", reason: "heyyy couldn't fetch the site's files." };
  }
  await progress("changing");

  const changed = new Set<string>();
  // Files the AI only saw the start of (read_file cuts at MAX_READ): writing one whole would lose its end (#205).
  const cutOff = new Set<string>();
  let checks = 0;
  const messages: Message[] = [
    { role: "system", content: await withBrief(box, SYSTEM) },
    { role: "user", content: request },
  ];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    let reply;
    try {
      reply = await brain.next(messages, TOOLS);
    } catch (error) {
      console.error("AI failed", name, error);
      return { ok: false, name, kind: "error", reason: "heyyy's AI isn't answering just now. Please try again in a minute." };
    }
    messages.push({ role: "assistant", content: reply.content, tool_calls: reply.tool_calls.length ? reply.tool_calls : undefined });
    if (reply.tool_calls.length === 0) {
      // Talking without a tool: nudge it to finish properly.
      messages.push({ role: "user", content: "Use a tool: write_file to change something, then done, or cannot_do." });
      continue;
    }

    for (const call of reply.tool_calls) {
      const args = parse(call.function.arguments);
      if (call.function.name === "cannot_do") return { ok: false, name, kind: "miss", reason: text(args.reason) || "heyyy can't do that yet." };
      if (call.function.name === "done") {
        if (changed.size === 0) return { ok: false, name, kind: "miss", reason: text(args.summary) || "heyyy didn't find anything to change." };
        // Nothing is committed unless the site builds and every page passes WCAG 2.1 AA (ADR 0006, #131).
        await progress("checking");
        const verdict = await verify(box, name);
        if (verdict.kind === "fix") await progress("changing");
        if (verdict.kind === "pass") {
          const summary = text(args.summary);
          const message = { subject: commitSubject(args.commit, summary), body: `Asked: "${asked.trim()}"` };
          // The ideas go in the brief, so the repo always says what's next (#171).
          const aiChangedBrief = changed.has("AGENTS.md");
          const ideas = keepIdeas ? cleanOptions(args.ideas) : null;
          const wroteIdeas = ideas ? await writeSection(box, "Ideas", ideasSection(ideas)) : false;
          const wroteUpNext = options.upNext ? await writeSection(box, "Up next", upNextSection(options.upNext)) : false;
          if (wroteIdeas || wroteUpNext) changed.add("AGENTS.md");
          return commitAndPush(box, name, message, summary, [...changed].sort(), remote, password, ideas, aiChangedBrief);
        }
        if (verdict.kind === "unavailable") return { ok: false, name, kind: "error", reason: UNCHECKED };
        checks++;
        if (checks >= MAX_CHECKS) return { ok: false, name, kind: "miss", reason: "heyyy couldn't make that change in a way everyone can use, so nothing was saved." };
        messages.push({ role: "tool", tool_call_id: call.id, content: verdict.feedback });
        // Every tool call needs an answer, even the ones after done that never ran.
        for (const skipped of reply.tool_calls.slice(reply.tool_calls.indexOf(call) + 1)) {
          messages.push({ role: "tool", tool_call_id: skipped.id, content: "Not run: fix the problems above first." });
        }
        break;
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: await tryTool(box, name, call.function.name, args, changed, cutOff) });
    }
  }
  return { ok: false, name, kind: "error", reason: "heyyy couldn't finish this request. Try asking for a smaller change." };
}

// The site's brief goes in front of the AI on every request. Older sites have none yet.
async function withBrief(box: EditBox, system: string): Promise<string> {
  const result = await box.run(["cat", `${SOURCE}/AGENTS.md`], SOURCE);
  if (result.exitCode !== 0 || !result.stdout.trim()) return system;
  return `${system}\n\nThe site's brief (AGENTS.md):\n${result.stdout.slice(0, MAX_BRIEF)}`;
}

// Rewrites one section of the brief (Ideas, Up next). A site with no brief keeps none: its ideas and Up next still
// reach the site page.
async function writeSection(box: EditBox, heading: string, body: string): Promise<boolean> {
  const brief = await box.run(["cat", `${SOURCE}/AGENTS.md`], SOURCE);
  if (brief.exitCode !== 0 || !brief.stdout.trim()) return false;
  await box.write(`${SOURCE}/AGENTS.md`, withSection(brief.stdout, heading, body));
  return true;
}

const UNCHECKED = "heyyy couldn't check your change for accessibility just now, so nothing was saved. Please try again in a few minutes.";
const MAX_LISTED = 10;

// Builds the edited files and checks every page. Feedback is written for the model, which fixes what it can.
async function verify(box: EditBox, name: string): Promise<{ kind: "pass" } | { kind: "unavailable" } | { kind: "fix"; feedback: string }> {
  await box.run(["rm", "-rf", OUTPUT], "/workspace");
  const hugo = await runHugo(box, name, SOURCE);
  if (!hugo.ok) return { kind: "fix", feedback: `Not done: Hugo couldn't build the site after your change. Fix it, then call done again.\n${hugo.log}` };
  let check: CheckResult;
  try {
    check = await checkSite(box, name);
  } catch (error) {
    console.error("Check crashed", name, error);
    return { kind: "unavailable" };
  }
  if (!check.ok) {
    console.error("Check failed", name, check.log);
    return { kind: "unavailable" };
  }
  if (check.violations.length === 0) return { kind: "pass" };
  const listed = check.violations
    .slice(0, MAX_LISTED)
    .map((v) => `- ${v.page}: ${v.help} (${v.rule}), ${v.nodes} ${v.nodes === 1 ? "place" : "places"}, e.g. ${v.example}. ${v.summary.replace(/\s+/g, " ").trim()}`)
    .join("\n");
  const more = check.violations.length > MAX_LISTED ? `\n...and ${check.violations.length - MAX_LISTED} more.` : "";
  return {
    kind: "fix",
    feedback: `Not done: these pages fail WCAG 2.1 AA. Fix them, keeping as close to the request as you can, then call done again. If you had to do something different from what was asked, say so in done's summary.\n${listed}${more}`,
  };
}

// A tool that fails tells the AI in plain words, so it can carry on; the details go to the logs (#221).
async function tryTool(box: EditBox, site: string, name: string, args: Record<string, unknown>, changed: Set<string>, cutOff: Set<string>): Promise<string> {
  try {
    return await runTool(box, name, args, changed, cutOff);
  } catch (error) {
    console.error("Tool failed", site, name, error);
    return name === "list_files" ? "That folder doesn't exist yet." : "That didn't work. Try something else.";
  }
}

async function runTool(box: EditBox, name: string, args: Record<string, unknown>, changed: Set<string>, cutOff: Set<string>): Promise<string> {
  if (name === "list_files") {
    const dir = args.dir === undefined || args.dir === "" ? "" : args.dir;
    const checked = dir === "" ? { path: "" } : safePath(dir, "read");
    if ("error" in checked) return checked.error;
    const prefix = checked.path ? `${checked.path}/` : "";
    const inTheme = checked.path === "_vendor" || checked.path.startsWith("_vendor/");
    const all = (await box.list(`${SOURCE}/${checked.path}`)).map((file) => file.path);
    // The theme is hundreds of files: the top of the site only points to it, and a folder inside it lists on request.
    const files = all.filter((path) => isSitePath(`${prefix}${path}`) || (inTheme && `${prefix}${path}`.startsWith("_vendor/")));
    const lines = files.slice(0, MAX_LISTED_FILES);
    if (files.length > lines.length) lines.push(`(and ${files.length - lines.length} more: list a folder inside to see them)`);
    if (checked.path === "" && all.some((path) => path.startsWith("_vendor/"))) lines.push("_vendor/ (the theme's files: list it to look inside; you can read them but not change them)");
    return lines.length ? lines.join("\n") : "(empty)";
  }
  if (name === "read_file") {
    const checked = safePath(args.path, "read");
    if ("error" in checked) return checked.error;
    const result = await box.run(["cat", `${SOURCE}/${checked.path}`], SOURCE);
    if (result.exitCode !== 0) return "No such file.";
    if (result.stdout.length <= MAX_READ) return result.stdout;
    cutOff.add(checked.path);
    return `${result.stdout.slice(0, MAX_READ)}\n(cut off: this file is longer. Use edit_file to change it; write_file would lose the rest.)`;
  }
  if (name === "edit_file") {
    const checked = safePath(args.path);
    if ("error" in checked) return checked.error;
    if (typeof args.find !== "string" || !args.find) return "Give the exact text to find.";
    if (typeof args.replace !== "string") return "Give the text to put in its place (empty to remove it).";
    const file = await box.run(["cat", `${SOURCE}/${checked.path}`], SOURCE);
    if (file.exitCode !== 0) return "No such file.";
    const found = file.stdout.split(args.find).length - 1;
    if (found === 0) return "That text isn't in the file. Read it again and copy the text exactly.";
    if (found > 1) return `That text appears ${found} times. Include more of the text around it so it matches one place.`;
    // Sliced, not String.replace: the owner's text may contain $ patterns.
    const at = file.stdout.indexOf(args.find);
    const edited = file.stdout.slice(0, at) + args.replace + file.stdout.slice(at + args.find.length);
    if (edited.length > MAX_EDITABLE) return "That file is too big.";
    await box.write(`${SOURCE}/${checked.path}`, edited);
    changed.add(checked.path);
    return "Edited.";
  }
  if (name === "write_file") {
    const checked = safePath(args.path);
    if ("error" in checked) return checked.error;
    if (typeof args.contents !== "string") return "Give the file's whole contents.";
    if (args.contents.length > MAX_FILE) return "That file is too big.";
    if (cutOff.has(checked.path)) return "You only saw the start of that file, so writing it whole would lose the rest. Use edit_file to change part of it.";
    await box.write(`${SOURCE}/${checked.path}`, args.contents);
    changed.add(checked.path);
    return "Saved.";
  }
  if (name === "delete_file") {
    const checked = deletable(args.path);
    if ("error" in checked) return checked.error;
    if (!(await exists(box, checked.path))) return "No such file or folder.";
    const removed = await box.run(["rm", "-rf", `${SOURCE}/${checked.path}`], SOURCE);
    if (removed.exitCode !== 0) return "That didn't work. Try something else.";
    changed.add(checked.path);
    return "Deleted.";
  }
  if (name === "rename_file") {
    const from = deletable(args.from);
    if ("error" in from) return from.error;
    const to = deletable(args.to);
    if ("error" in to) return to.error;
    if (from.path === to.path || to.path.startsWith(`${from.path}/`)) return "Give a different place to move it to.";
    if (!(await exists(box, from.path))) return "No such file or folder.";
    if (await exists(box, to.path)) return "Something is already there.";
    await box.run(["mkdir", "-p", `${SOURCE}/${to.path.slice(0, to.path.lastIndexOf("/"))}`], SOURCE);
    const moved = await box.run(["mv", `${SOURCE}/${from.path}`, `${SOURCE}/${to.path}`], SOURCE);
    if (moved.exitCode !== 0) return "That didn't work. Try something else.";
    changed.add(from.path);
    changed.add(to.path);
    return "Moved.";
  }
  return `There is no tool called ${name}.`;
}

// A path the AI may delete or move (#204): one inside a site folder. The folders themselves and the top-level
// settings stay, since a site without them doesn't build; undo (ADR 0013) brings anything else back.
function deletable(raw: unknown): { path: string } | { error: string } {
  const checked = safePath(raw);
  if ("error" in checked) return checked;
  if (!checked.path.includes("/")) return { error: `${checked.path} can't be deleted or moved, but the files inside it can.` };
  return checked;
}

async function exists(box: EditBox, path: string): Promise<boolean> {
  return (await box.run(["test", "-e", `${SOURCE}/${path}`], SOURCE)).exitCode === 0;
}

// Site commits read like the monorepo's (#167): "feat: add opening hours to the home page". When the AI's line
// doesn't fit that shape, heyyy builds one from its summary for the owner.
const COMMIT_TYPES = ["feat", "fix", "style"];
const MAX_SUBJECT = 72;

export function commitSubject(given: unknown, summary: string): string {
  const line = typeof given === "string" ? given.replace(/\s+/g, " ").trim().replace(/\.+$/, "") : "";
  const match = /^([a-z]+): (\S.*)$/i.exec(line);
  if (match && COMMIT_TYPES.includes(match[1].toLowerCase())) {
    const subject = `${match[1].toLowerCase()}: ${lowerFirst(match[2])}`;
    if (subject.length <= MAX_SUBJECT) return subject;
  }
  const subject = `feat: ${lowerFirst(summary.replace(/\s+/g, " ").trim().replace(/\.+$/, "")) || "change the site"}`;
  if (subject.length <= MAX_SUBJECT) return subject;
  const cut = subject.slice(0, MAX_SUBJECT);
  const space = cut.lastIndexOf(" ");
  return space > "feat:".length ? cut.slice(0, space) : cut;
}

function lowerFirst(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

// The brief's files. They're committed apart from the change, the way the monorepo keeps CLAUDE.md and ADRs
// apart from code (ADR 0015).
const BRIEF_FILES = ["AGENTS.md", "CLAUDE.md"];

// Commits the change, then the brief as its own docs commit, then pushes both. The change's commit is the one
// recorded, and what undo reverts (#133). A request that only changed the brief is just the docs commit.
async function commitAndPush(
  box: EditBox,
  name: string,
  message: { subject: string; body: string },
  summary: string,
  files: string[],
  remote: string,
  password: string,
  ideas: Option[] | null,
  aiChangedBrief: boolean,
): Promise<ChangeResult> {
  const failed = (argv: string[], stderr: string): ChangeResult => {
    console.error("Change failed", name, argv.join(" "), stderr);
    return { ok: false, name, kind: "error", reason: "heyyy couldn't save the change." };
  };
  const commit = (subject: string): [string, ...string[]] => ["git", "-c", "user.name=heyyy", "-c", "user.email=sites@heyyy.website", "commit", "--quiet", "-m", subject, "-m", message.body];
  const siteFiles = files.filter((file) => !BRIEF_FILES.includes(file));
  const briefFiles = files.filter((file) => BRIEF_FILES.includes(file));
  let changeCommit = "";
  let changeSubject = message.subject;

  if (siteFiles.length) {
    for (const argv of [["git", "add", "-A", "--", ...siteFiles], commit(message.subject)] as [string, ...string[]][]) {
      const result = await box.run(argv, SOURCE);
      if (result.exitCode !== 0) return failed(argv, result.stderr);
    }
    changeCommit = (await box.run(["git", "rev-parse", "HEAD"], SOURCE)).stdout.trim();
  }

  if (briefFiles.length) {
    const add: [string, ...string[]] = ["git", "add", "-A", "--", ...briefFiles];
    const added = await box.run(add, SOURCE);
    if (added.exitCode !== 0) return failed(add, added.stderr);
    // Exit 1 means something is staged: the brief really changed.
    const staged = await box.run(["git", "diff", "--cached", "--quiet"], SOURCE);
    if (staged.exitCode === 1) {
      const subject = !siteFiles.length ? docsSubject(message.subject) : aiChangedBrief ? "docs: update the site's brief" : "docs: refresh the site's next ideas";
      const argv = commit(subject);
      const result = await box.run(argv, SOURCE);
      if (result.exitCode !== 0) return failed(argv, result.stderr);
      if (!changeCommit) {
        changeCommit = (await box.run(["git", "rev-parse", "HEAD"], SOURCE)).stdout.trim();
        changeSubject = subject;
      }
    }
  }

  if (!changeCommit) return { ok: false, name, kind: "miss", reason: summary || "heyyy didn't find anything to change." };
  try {
    await box.push(remote, password, SOURCE);
  } catch (error) {
    console.error("Push failed", name, error);
    return { ok: false, name, kind: "error", reason: "heyyy made the change but couldn't save it to your site. Nothing changed." };
  }
  return { ok: true, name, summary: summary || "Changed your site.", commit: changeCommit, subject: changeSubject, files, ideas };
}

// A brief-only request ("from now on call it the shop") keeps the AI's words with the docs type.
export function docsSubject(subject: string): string {
  return `docs: ${subject.replace(/^[a-z]+: /, "")}`;
}

function parse(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 300) : "";
}
