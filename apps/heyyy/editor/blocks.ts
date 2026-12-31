// Finds a page's parts in its Markdown source, so a tap on the page can change them and nothing else (#1133). A block is
// words (a paragraph, a heading, a list, a table's cell, or the page's summary) or a part with a form (a table, code, a
// picture, a step, a glossary word, a video). `mark` puts a comment before each one, which Hugo keeps in the page, so the
// editor knows which element came from which text.
import { createHash } from "node:crypto";

export type Words = "paragraph" | "heading" | "list" | "summary" | "cell";
export type Kind = Words | "table" | "code" | "image" | "step" | "term" | "video" | "figure" | "empty";
// What the + can add: these, or a "question" with its answer.
export type Adds = "paragraph" | "list" | "heading" | "question" | "image" | "table" | "code" | "video" | "term" | "step";

export interface Range {
  start: number;
  end: number;
}
export interface Block extends Range {
  // Its place among the page's blocks and a hash of its text: "3:1a2b3c4d". The summary's place is "summary".
  id: string;
  kind: Kind;
  // `start` and `end` are where its text is. A heading's leave out its #s; a summary's leave out its quotes.
  text: string;
  // All of it, as it moves or is deleted. A question's has its answer.
  unit: Range;
  // Blocks it can trade places with have the same group.
  group: string;
  // What can go after it, and where that goes.
  adds: Adds[];
  slot: number;
  // A question, which can have something to look at above its answer.
  look: boolean;
  // The first thing in an answer, a step or the assignment, so there can be a + above it too.
  first: boolean;
  // Where a cell is: its table's place, row and column. The header is row 0.
  cell?: { table: number; row: number; column: number };
}

interface Line {
  text: string;
  start: number;
  end: number;
}

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^#{1,6}\s+/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+/;
const SHORTCODE = /^\s*\{\{[<%]/;
const TABLE = /^\s*\|/;
const HTML = /^\s*<[a-z/!]/i;
const QUOTE = /^\s*>/;
const RULE = /^\s{0,3}([-*_=])(\s*\1)+\s*$/;
const IMAGE = /^\s*!\[/;
// A heading or list item with no words yet.
const EMPTY = /^\s*(#{1,6}|[-*+]|\d{1,9}[.)])\s*$/;
const CLOSES = /^\s*\{\{[<%]\s*\/\s*([\w-]+)\s*[>%]\}\}\s*$/;
const SUMMARY = /^summary:[ \t]*(.*?)[ \t]*$/m;

export const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 8);

const blank = (line: Line) => line.text.trim() === "";
const other = (text: string) => [FENCE, HEADING, SHORTCODE, TABLE, HTML, QUOTE, RULE, IMAGE, EMPTY].some((kind) => kind.test(text));

// Where the page's own text starts, after its front matter.
export function bodyStart(source: string): number {
  return source.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/)?.[0].length ?? 0;
}

const BODY: Adds[] = ["paragraph", "list", "image", "table", "code", "video"];
// What can go between a question and its answer: something to look at (root ADR 0029). A word goes in the answer (0035).
export const LOOK: Adds[] = ["image", "table", "code", "video"];
// The shortcodes that hold words, and so can be added to.
const HOLDS = ["collapse", "step", "code-org", "terms"];
const PARTS: Record<string, Kind> = { define: "term", video: "video", figure: "figure" };

interface Frame {
  name: string;
  id: number;
  // The headings it's under right now, biggest first.
  under: { level: number; at: number; text: string }[];
  filled: boolean;
  started?: boolean;
  block?: Omit<Block, "id">;
}

export function scan(source: string): Block[] {
  const found: Omit<Block, "id">[] = [];
  const body = bodyStart(source);
  const lesson = /^## Lesson[ \t]*$/m.test(source.slice(body));
  let frames: Frame[] = [{ name: "", id: 0, under: [], filled: true }];
  let opened = 0;

  function addsHere(level = 9): Adds[] {
    const { name, under } = frames.at(-1)!;
    if (name === "path") return ["step"];
    if (HOLDS.includes(name)) return name === "collapse" ? [...BODY, "term"] : BODY;
    if (name) return [];
    const main = under.find((each) => each.level === 2)?.text;
    if (!lesson) return ["paragraph", "heading", ...BODY.slice(1), "term"];
    if (main !== "Lesson") return main === "Goal" || main === "Assignment" ? [] : BODY;
    return level < 9 || !under.some((each) => each.level > 2) ? ["question"] : LOOK;
  }
  function add(kind: Kind, start: number, end: number, more: Partial<Block> = {}) {
    const frame = frames.at(-1)!;
    const lineStart = source.lastIndexOf("\n", start - 1) + 1;
    const block = { kind, start, end, text: source.slice(start, end), unit: { start: lineStart, end }, group: `${frame.id}:${frame.under.at(-1)?.at ?? ""}`, adds: addsHere(), slot: end, look: false, first: !!frame.name && !frame.started && kind !== "empty", ...more };
    frame.started = true;
    found.push(block);
    return block;
  }

  const lines: Line[] = [];
  for (let at = body; at < source.length; ) {
    const next = source.indexOf("\n", at);
    const end = next === -1 ? source.length : next;
    lines.push({ text: source.slice(at, end), start: at, end });
    at = end + 1;
  }

  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    const frame = frames.at(-1)!;
    const closes = line.text.match(CLOSES);
    if (!blank(line) && !closes) frame.filled = true;
    const fence = line.text.match(FENCE);
    if (fence) {
      const first = i++;
      while (i < lines.length && !lines[i].text.trim().startsWith(fence[1])) i++;
      if (i < lines.length && /^\S/.test(line.text)) add("code", line.start, lines[i].end);
      else i = Math.max(i, first);
      i++;
    } else if (HEADING.test(line.text)) {
      const level = line.text.match(HEADING)![0].trim().length;
      frame.under = frame.under.filter((each) => each.level < level);
      const group = `${frame.id}h${level}:${frame.under.at(-1)?.at ?? ""}`;
      const text = line.text.replace(HEADING, "").trim();
      frame.under.push({ level, at: line.start, text });
      const question = lesson && !frame.name && level === 3 && frame.under[0]?.text === "Lesson";
      const end = level > 2 ? sectionEnd(source, line.end, level) : line.end;
      add("heading", line.start + line.text.match(HEADING)![0].length, line.end, { unit: { start: line.start, end }, group, adds: addsHere(level), slot: question ? end : line.end, look: question });
      i++;
    } else if (closes) {
      const at = frames.map(({ name }) => name).lastIndexOf(closes[1]);
      if (at > 0) {
        const closing = frames[at];
        if (!closing.filled && ["collapse", "step", "path"].includes(closing.name)) add("empty", line.start, line.start);
        if (closing.block) closeAt(closing.block, line.end);
        frames = frames.slice(0, at);
      }
      i++;
    } else if (SHORTCODE.test(line.text)) {
      // A shortcode can run over several lines.
      const first = i;
      while (i < lines.length && !/[>%]\}\}/.test(lines[i].text)) i++;
      const last = lines[Math.min(i++, lines.length - 1)];
      const text = source.slice(line.start, last.end);
      const [tag, name, slash] = text.match(/^\s*\{\{[<%]\s*([\w-]+)[\s\S]*?(\/?)[>%]\}\}/) ?? [text, "", "/"];
      const more = text.slice(tag.length).trim();
      const kind = frame.name === "path" ? "step" : PARTS[name];
      const after = source.slice(last.end);
      const next = after.search(new RegExp(`\\{\\{[<%]\\s*${name}\\b[^}]*[^/}][>%]\\}\\}`));
      const closer = after.search(new RegExp(`\\{\\{[<%]\\s*/\\s*${name}\\s*[>%]`));
      const pair = !slash && !more && closer !== -1 && (next === -1 || closer < next);
      const inside = /^\S/.test(line.text) && (!more || more.startsWith("{{")) && kind;
      const block = inside ? add(kind, line.start, last.end) : undefined;
      if (pair) frames.push({ name, id: ++opened, under: [], filled: false, block });
      if (i === first) i++;
    } else if (/^\s*<!--/.test(line.text)) {
      // Words hidden in a comment stay hidden: a comment inside it would end it early.
      while (i < lines.length && !lines[i].text.includes("-->")) i++;
      i++;
    } else if (HTML.test(line.text) || QUOTE.test(line.text)) {
      while (i < lines.length && !blank(lines[i]) && !SHORTCODE.test(lines[i].text)) i++;
    } else if (/^\|/.test(line.text) && /^\|[\s:|-]+$/.test(lines[i + 1]?.text ?? "")) {
      const first = i;
      while (i < lines.length && /^\|/.test(lines[i].text)) i++;
      const table = found.length;
      add("table", line.start, lines[i - 1].end);
      lines.slice(first, i).forEach((each, n) => {
        if (n !== 1) cells(each.text).forEach(({ start, end }, column) => add("cell", each.start + start, each.start + end, { adds: [], group: "", cell: { table, row: n && n - 1, column } }));
      });
    } else if (/^!\[[^\]]*\]\([^()\s]+( "[^"]*")?\)\s*$/.test(line.text) && (!lines[i + 1] || blank(lines[i + 1]) || SHORTCODE.test(lines[i + 1].text))) {
      add("image", line.start, line.end);
      i++;
    } else if (blank(line) || (other(line.text) && !ITEM.test(line.text)) || RULE.test(line.text)) {
      i++;
    } else if (ITEM.test(line.text)) {
      const first = i;
      const numbered = (text: string) => /^\s*\d/.test(text);
      let last = i++;
      while (i < lines.length) {
        const text = lines[i].text;
        if (blank(lines[i])) {
          i++;
          continue;
        }
        const item = text.match(ITEM);
        const inside = /^\s{2,}/.test(text);
        if (item && !item[1] && numbered(text) !== numbered(lines[first].text)) break;
        // After a blank line, only another item or an indented line is still the list.
        if (!item && !inside && last !== i - 1) break;
        if (!item && !inside && other(text)) break;
        if (SHORTCODE.test(text)) break;
        last = i++;
      }
      i = last + 1;
      add("list", lines[first].start, lines[last].end);
    } else {
      const first = i++;
      while (i < lines.length && !blank(lines[i]) && !other(lines[i].text) && !ITEM.test(lines[i].text)) i++;
      const last = i - 1;
      // A line of dashes under text makes it a heading: leave it alone.
      if (i < lines.length && RULE.test(lines[i].text)) i++;
      else add("paragraph", lines[first].start, lines[last].end);
    }
  }

  const blocks: Block[] = found.map((block, n) => ({ id: `${n}:${hash(block.text)}`, ...block }));
  const summary = source.slice(0, body).match(SUMMARY);
  if (summary && summary[1]) {
    const start = summary.index! + summary[0].indexOf(summary[1], "summary:".length);
    const end = start + summary[1].length;
    blocks.push({ id: `summary:${hash(summary[1])}`, kind: "summary", start, end, text: summary[1], unit: { start, end }, group: "", adds: [], slot: end, look: false, first: false });
  }
  return blocks;

  function closeAt(block: Omit<Block, "id">, end: number) {
    block.end = block.unit.end = block.slot = end;
    block.text = source.slice(block.start, end);
  }
}

// Where each cell's words are in a table's line, without the spaces around them.
export function cells(line: string): Range[] {
  const ends = [...line.matchAll(/(?<!\\)\|/g)].map(({ index }) => index);
  return ends.slice(0, -1).map((from, i) => {
    const text = line.slice(from + 1, ends[i + 1]);
    const words = text.trim();
    const start = from + 1 + (words ? text.indexOf(words) : Math.min(1, text.length));
    return { start, end: start + words.length };
  });
}

// The blocks it could trade places with, in order.
export const siblings = (blocks: Block[], block: Block) => (stays(block) ? [block] : blocks.filter((each) => each.group === block.group && !stays(each)));
const stays = (block: Block) => ["summary", "cell", "empty"].includes(block.kind) || (block.kind === "heading" && Number(block.group.match(/h(\d):/)?.[1]) < 3);

// The page's source with a comment before each block, naming its file and block, and one at the top naming this version.
export function mark(source: string, file: string): string {
  const body = bodyStart(source);
  if (!source.slice(body).trim()) return source;
  let out = "";
  let at = body;
  for (const block of scan(source).filter(({ kind }) => kind !== "summary" && kind !== "cell")) {
    const line = source.lastIndexOf("\n", block.start - 1) + 1;
    out += `${source.slice(at, line)}<!--edit:${block.kind}:${file}#${block.id}-->\n`;
    at = line;
  }
  return `${source.slice(0, body)}<!--edit-version:${hash(source)}-->\n${out}${source.slice(at)}`;
}

// A summary as its front matter holds it, and back.
export const readSummary = (raw: string) => {
  if (/^".*"$/.test(raw)) return JSON.parse(raw) as string;
  return /^'.*'$/.test(raw) ? raw.slice(1, -1).replaceAll("''", "'") : raw;
};
export const writeSummary = (text: string) =>
  /^[A-Za-z0-9][^#:]*$/.test(text) && !/^(true|false|yes|no|null|[\d.]+)$/i.test(text) ? text : JSON.stringify(text);

// The block with this name, even if it moved. undefined when its words aren't there any more.
export function find(source: string, id: string): Block | undefined {
  const blocks = scan(source);
  const [place, was] = id.split(":");
  const same = blocks.filter((block) => block.id.endsWith(`:${was}`) && (block.kind === "summary") === (place === "summary"));
  return blocks.find((block) => block.id === id) ?? (same.length === 1 ? same[0] : undefined);
}

// What deleting a block takes out of the file, or null when it has to stay: the summary and a page's main headings (# and
// ##). A smaller heading takes everything under it too: an answer left behind would join the question before it.
export function removal(source: string, block: Block): { start: number; end: number } | null {
  if (stays(block)) return null;
  let { start, end } = block.unit;
  // Keeps one blank line between what's left on each side.
  const rest = source.slice(end);
  const spaced = start === bodyStart(source) || /\n[ \t]*\r?\n$/.test(source.slice(0, start));
  end += rest.match(spaced ? /^([ \t]*\r?\n)*/ : /^[ \t]*\r?\n/)?.[0].length ?? 0;
  if (!source.slice(end).trim()) {
    end = source.length;
    start = Math.max(bodyStart(source), source.slice(0, start).trimEnd().length + 1);
  }
  return { start, end };
}
// Where a heading's part of the page ends: at the next heading as big, or where the shortcode it's inside closes.
function sectionEnd(source: string, from: number, level: number): number {
  const inside: string[] = [];
  let until: RegExp | null = null;
  let end = from;
  for (let at = source.indexOf("\n", from) + 1; at > 0 && at < source.length; ) {
    const next = source.indexOf("\n", at);
    const stop = next === -1 ? source.length : next;
    const text = source.slice(at, stop);
    if (until) {
      if (until.test(text)) until = null;
    } else if (FENCE.test(text)) until = new RegExp(`^\\s*${text.match(FENCE)![1]}`);
    else if (/^\s*<!--/.test(text) && !text.includes("-->")) until = /-->/;
    else {
      if ((text.match(/^(#{1,6})\s/)?.[1].length ?? 9) <= level) return end;
      for (const [, slash, name] of text.matchAll(/\{\{[<%]\s*(\/?)\s*([\w-]+)/g)) {
        if (!slash) inside.push(name);
        else if (!inside.includes(name)) return end;
        else inside.length = inside.lastIndexOf(name);
      }
    }
    if (text.trim()) end = stop;
    at = next === -1 ? 0 : next + 1;
  }
  return end;
}

// Trades places with the block before or after it. null when there isn't one.
export function moved(source: string, blocks: Block[], block: Block, by: 1 | -1): (Range & { to: string }) | null {
  const all = siblings(blocks, block);
  const here = all.findIndex(({ id }) => id === block.id);
  const other = here === -1 ? undefined : all[here + by];
  if (!other) return null;
  const [a, b] = by === 1 ? [block.unit, other.unit] : [other.unit, block.unit];
  const between = source.slice(a.end, b.start);
  // Side by side, a list and a paragraph would join.
  const gap = between === "\n" && block.kind !== "step" ? "\n\n" : between;
  return { start: a.start, end: b.end, to: source.slice(b.start, b.end) + gap + source.slice(a.start, a.end) };
}

// Puts new text after a block, with a blank line on each side where one is needed. `look` is above a question's answer,
// and `before` is above the block.
export function added(source: string, block: Block, text: string, where: "" | "look" | "before" = ""): Range & { to: string } {
  const look = where === "look";
  if (where === "before") return { start: block.unit.start, end: block.unit.start, to: `${text}${block.kind === "step" ? "\n" : "\n\n"}` };
  if (block.kind === "empty") return { start: block.start, end: block.start, to: `${text}\n${/\n\n$/.test(source.slice(0, block.start)) ? "\n" : ""}` };
  const at = look ? block.end : block.slot;
  if (block.kind === "step") return { start: at, end: at, to: `\n${text}` };
  const next = source.slice(at + 1).split("\n", 1)[0];
  return { start: at, end: at, to: `\n\n${text}${next.trim() && (look || !CLOSES.test(next)) ? "\n" : ""}` };
}

// One change to a file, and the words around it, so it can be undone after the file has changed somewhere else.
export interface Change {
  file: string;
  before: string;
  from: string;
  to: string;
  after: string;
  // Blocks came, went or moved, so the page has to load again to show it.
  whole?: boolean;
}
export const change = (file: string, source: string, start: number, end: number, to: string, whole = false): Change => ({
  file,
  whole,
  before: source.slice(Math.max(0, start - 200), start),
  from: source.slice(start, end),
  to,
  after: source.slice(end, end + 200),
});
export const opposite = (one: Change): Change => ({ ...one, from: one.to, to: one.from });
// Where a change goes in the file as it is now, or -1 when its words or its place aren't there any more, exactly once.
export function place(source: string, { before, from, after }: Change): number {
  for (const near of [200, 80, 30]) {
    const lead = before.slice(-near);
    const wanted = lead + from + after.slice(0, near);
    const at = source.indexOf(wanted);
    if (at !== -1) return source.indexOf(wanted, at + 1) === -1 ? at + lead.length : -1;
  }
  return -1;
}
