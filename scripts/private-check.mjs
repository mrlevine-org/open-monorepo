// Stops private things before they go out (#1166): keys, emails, phone numbers, photos nobody has looked at or that say where
// they were taken, and the words on Mr. Levine's private list. It never prints what it found, because logs are public too.
//   node scripts/private-check.mjs --staged        a commit being made (.githooks/pre-commit)
//   node scripts/private-check.mjs --message <file> its message (.githooks/commit-msg)
//   node scripts/private-check.mjs --push          every commit about to be pushed (.githooks/pre-push), from git on stdin
//   node scripts/private-check.mjs --pull-request  a pull request, from env: TITLE, BODY, AUTHOR, BASE and HEAD
//   node scripts/private-check.mjs --claude        a command Claude is about to run (.claude/settings.json), as JSON on stdin
// The private list can't be in the repo. It's in Cloudflare, and classroom checks text against it for Mr. Levine's GitHub sign-in (classroom
// ADR 0014), so every computer he signs in on is covered. GitHub's own jobs use the PRIVATE_WORDS secret, so a new word goes in both.
// Something found that's really fine to publish goes in scripts/private-ok.txt, with Mr. Levine's OK. So does each new photo,
// as "photo <the code this prints>", once Claude has looked at it: one that shows a face or a name needs Mr. Levine's OK first.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const KEYS = /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|AIza[\w-]{30,}|xox[abprs]-[\w-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|\b\d{3,6}~[A-Za-z0-9]{40,}|\beyJ[\w-]{20,}\.[\w-]{20,}/;
const EMAILS = /[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// Made-up addresses, GitHub's own, and the products' public ones.
const FINE_EMAIL = /@(?:[\w-]+\.)*(?:example(?:\.\w+)?|test|invalid|noreply\.github\.com)$|^(?:git@github\.com|noreply@(?:github|anthropic)\.com)$|@(?:mytextmate\.com|heyyy\.website|mrlevine\.(?:com|org))$/i;
const PHONES = /(?<![\w.\/=-])(?:\+?1[ .-]?)?\(?([2-9]\d{2})\)?[ .-]?([2-9]\d{2})[ .-]?(\d{4})(?![\w-]|\.\d)/g;
const PHOTO = /\.(?:jpe?g|png|webp|gif|heic|heif|tiff?|avif)$/i;

const digits = (text) => text.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
const listed = (text) => text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));

// The kinds of private thing in a text, without the thing itself.
export function findPrivate(text, { words = [], ok = [] } = {}) {
  const found = new Set();
  const fine = new Set(ok.map((item) => item.toLowerCase()));
  if (KEYS.test(text)) found.add("a key or token");
  for (const [email] of text.matchAll(EMAILS)) if (!FINE_EMAIL.test(email) && !fine.has(email.toLowerCase())) found.add("an email address");
  for (const [phone, , exchange] of text.matchAll(PHONES)) {
    const number = digits(phone);
    // 555 numbers are made up. A bare run of 10 digits is more often an ID than a phone number, unless it has a +1.
    if (exchange === "555" || number.startsWith("555") || fine.has(number)) continue;
    if (/[ ().-]/.test(phone.trim()) || phone.startsWith("+1")) found.add("a phone number");
  }
  for (const word of words) {
    if (fine.has(word.toLowerCase())) continue;
    const pattern = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    if (new RegExp(`(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])`, "i").test(text)) found.add("something on the private list");
  }
  return [...found];
}

// True when a JPEG, PNG or WebP carries a place: an Exif block with a GPS entry (tag 0x8825).
export function hasPlace(bytes) {
  const start = bytes.indexOf("Exif\0\0", 0, "latin1");
  const tiff = start >= 0 ? start + 6 : bytes.indexOf("eXIf", 0, "latin1") >= 0 ? bytes.indexOf("eXIf", 0, "latin1") + 4 : -1;
  if (tiff < 0 || tiff + 8 > bytes.length) return bytes.includes("GPSLatitude");
  const little = bytes.toString("latin1", tiff, tiff + 2) === "II";
  const u16 = (at) => (at + 2 > bytes.length ? 0 : little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at));
  const u32 = (at) => (at + 4 > bytes.length ? 0 : little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));
  const first = tiff + u32(tiff + 4);
  for (let i = 0; i < u16(first); i++) if (u16(first + 2 + i * 12) === 0x8825) return true;
  return bytes.includes("GPSLatitude");
}

// A short code for exactly this photo: any change to it makes a new one.
export const photoCode = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

// What's wrong with a new photo, if anything.
export function photoProblems(bytes, ok = []) {
  const problems = [];
  if (hasPlace(bytes)) problems.push("a photo that says where it was taken");
  if (!ok.includes(`photo ${photoCode(bytes)}`)) problems.push(`a new photo to look at first (photo ${photoCode(bytes)})`);
  return problems;
}

// The lines a diff adds, by file.
export function addedLines(diff) {
  const files = {};
  let file = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) file = line.slice(4).replace(/^b\//, "").replace(/^"|"$/g, "");
    else if (line.startsWith("+") && file) (files[file] ??= []).push(line.slice(1));
  }
  return files;
}

// What Claude is about to post or commit: the command itself, and any file it reads the text from. Null for other commands.
export function postedText(command, read = (file) => readFileSync(file, "utf8")) {
  if (!/\bgh\s+(?:issue|pr|release|gist|label|repo|project|api|workflow)\b|\bgit\s+(?:commit|tag)\b/.test(command)) return null;
  let text = command;
  for (const [, quoted, plain] of command.matchAll(/(?:--body-file|--notes-file|-F|--file|--input)[ =](?:"([^"]+)"|([^\s"';|&]+))/g)) {
    const file = quoted ?? plain;
    if (file === "-" || /^\w+=/.test(file)) continue;
    try { text += `\n${read(file)}`; } catch { /* a file that isn't there can't be posted */ }
  }
  return text;
}

// Why Claude may not run a command: it skips the checks, or pushes from a copy where they're off. Null when it's fine.
export function skipsChecks(command, hooksPath) {
  if (!/\bgit\b[^;&|\n]*\s(?:commit|push)\b/.test(command)) return null;
  if (/\s--no-verify\b|\bcore\.hooksPath\b/i.test(command)) return "it skips the checks that run before a commit or push";
  if (/\bgit\b[^;&|\n]*\spush\b/.test(command) && hooksPath !== ".githooks") return "the checks are off in this copy: run `npm install` first";
  return null;
}

// What git says is about to be pushed, one line for each branch: the branch's name there and its newest commit. Deleted ones are left out.
export const pushedRefs = (input) => input.split("\n").map((line) => line.split(" ")).filter(([, sha]) => sha && !/^0+$/.test(sha)).map(([, sha, name]) => ({ sha, name }));

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1e9 });

const ASK = "https://www.mrlevine.com/api/private-check";
const PIECE = 1_000_000, OVERLAP = 200, BATCH = 3_000_000;

// The texts to ask about, cut to sizes one request can hold. A cut overlaps, so a word on it is still found.
export function batches(texts) {
  const pieces = texts.flatMap(({ where, text }) => {
    const cut = [];
    for (let at = 0; at === 0 || at < text.length; at += PIECE - OVERLAP) cut.push({ where, text: text.slice(at, at + PIECE) });
    return cut;
  });
  const out = [[]];
  let size = 0;
  for (const piece of pieces) {
    if (size && size + piece.text.length > BATCH) out.push([]), size = 0;
    out.at(-1).push(piece), size += piece.text.length;
  }
  return out.filter((batch) => batch.length);
}

// The GitHub sign-in this computer already has, from gh or from git. Empty when there's none.
function signIn() {
  const quiet = { encoding: "utf8", stdio: ["pipe", "pipe", "ignore"], timeout: 5000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } };
  try { return execFileSync("gh", ["auth", "token"], quiet).trim(); } catch { /* no gh here: ask git */ }
  try { return execFileSync("git", ["credential", "fill"], { ...quiet, input: "protocol=https\nhost=github.com\n\n" }).match(/^password=(.+)$/m)?.[1] ?? ""; } catch { return ""; }
}

// Where a private word is, asked of Cloudflare. Throws when it can't say, so nothing is ever called fine without an answer.
export async function askCloudflare(texts, token, ask = fetch) {
  if (!token) throw new Error("this computer isn't signed in to GitHub (run `gh auth login`)");
  const found = new Set();
  for (const batch of batches(texts)) {
    const answer = await ask(ASK, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ texts: batch.map((piece) => piece.text) }), redirect: "error", signal: AbortSignal.timeout(8000) });
    const said = await answer.json().catch(() => null);
    if (!answer.ok || !Array.isArray(said?.stop)) throw new Error(said?.error ?? `it answered ${answer.status}`);
    for (const at of said.stop) found.add(batch[at].where);
  }
  return [...found];
}

async function main([mode, file]) {
  const words = process.env.PRIVATE_WORDS ? listed(process.env.PRIVATE_WORDS) : null;
  const okFile = join(import.meta.dirname, "private-ok.txt");
  const options = { words: words ?? [], ok: existsSync(okFile) ? listed(readFileSync(okFile, "utf8")) : [] };
  const problems = [], texts = [];
  const check = (where, text) => { texts.push({ where, text }); for (const kind of findPrivate(text, options)) problems.push(`${where}: ${kind}`); };
  const checkDiff = (range, blob) => {
    for (const [name, lines] of Object.entries(addedLines(git("diff", "--no-ext-diff", "--no-renames", "-U0", ...range)))) check(name, `${name}\n${lines.join("\n")}`);
    // The ones an owner sent through heyyy were checked there: by a model, then by Mr. Levine (heyyy ADR 0023).
    const checked = process.env.AUTHOR === "heyyy-requests[bot]";
    for (const name of git("diff", "--name-only", "--no-renames", "--diff-filter=AM", "-z", ...range).split("\0").filter((name) => PHOTO.test(name))) {
      const bytes = execFileSync("git", ["show", `${blob}:${name}`], { maxBuffer: 1e9 });
      for (const problem of photoProblems(bytes, checked ? [`photo ${photoCode(bytes)}`] : options.ok)) problems.push(`${name}: ${problem}`);
    }
  };
  if (mode === "--staged") checkDiff(["--cached"], "");
  else if (mode === "--message") check("The commit message", readFileSync(file, "utf8").split("\n").filter((line) => !line.startsWith("#")).join("\n"));
  else if (mode === "--push") {
    const refs = pushedRefs(readFileSync(0, "utf8"));
    for (const { name } of refs) check("A branch's name", name);
    // Each commit on its own, since one that adds something private and a later one that takes it out are both public.
    for (const sha of refs.length ? git("rev-list", ...refs.map((ref) => ref.sha), "--not", "--remotes").split("\n").filter(Boolean) : []) {
      const [parent = git("hash-object", "-t", "tree", "/dev/null").trim()] = git("log", "-1", "--format=%P", sha).trim().split(" ").filter(Boolean);
      check(`The message of commit ${sha.slice(0, 7)}`, git("log", "-1", "--format=%B", sha));
      checkDiff([parent, sha], sha);
    }
  } else if (mode === "--pull-request") {
    const { TITLE = "", BODY = "", BASE, HEAD } = process.env;
    check("The title", TITLE), check("The description", BODY);
    checkDiff([`${BASE}...${HEAD}`], HEAD);
    check("A commit message", git("log", "--format=%B", `${BASE}..${HEAD}`));
  } else if (mode === "--claude") {
    const command = JSON.parse(readFileSync(0, "utf8")).tool_input?.command ?? "";
    let hooksPath = "";
    try { hooksPath = git("config", "core.hooksPath").trim(); } catch { /* never set in this copy */ }
    const skips = skipsChecks(command, hooksPath);
    if (skips) problems.push(`This command: ${skips}`);
    const text = postedText(command);
    if (text === null && !skips) return;
    if (text !== null) check("This command", text);
  } else throw new Error("Say what to check: --staged, --message, --pull-request or --claude.");
  // A remix has no list, so there only the patterns are checked. That's fine for it, and not for this repo.
  if (!words && mode !== "--pull-request" && texts.length && /mrlevine-org\/(?:open-)?monorepo/.test(git("remote", "-v"))) {
    try {
      for (const where of await askCloudflare(texts, signIn())) problems.push(`${where}: something on the private list`);
    } catch (error) {
      // A commit is still only on this computer, and it's checked again when it's pushed.
      if (mode === "--staged" || mode === "--message") console.error(`The private list couldn't be checked (${error.message}). It will be before a push.`);
      else problems.push(`The private list couldn't be checked: ${error.message}. Nothing goes out until it can be; try again in a minute`);
    }
  }
  if (!words && mode === "--pull-request") console.log("::notice::PRIVATE_WORDS isn't set, so only keys, emails, phone numbers and photos were checked.");
  if (!problems.length) return;
  console.error(`Stopped, because this repo is public and what goes out can't be taken back:\n${problems.map((problem) => `- ${problem}`).join("\n")}\nTake it out. If it's really fine to publish, ask Mr. Levine, then add it to scripts/private-ok.txt (a word on the private list comes off the list instead).${problems.some((problem) => problem.includes("to look at first")) ? "\nLook at each new photo. No face and no name anyone could read: add its \"photo ...\" line to scripts/private-ok.txt. A face or a name: Mr. Levine decides first." : ""}`);
  process.exit(mode === "--claude" ? 2 : 1); // 2 is how a Claude Code hook refuses a command
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
