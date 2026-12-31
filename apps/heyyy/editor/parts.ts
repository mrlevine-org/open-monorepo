// Writes the parts of a page that aren't only words: a question with its answer, a step, a glossary word, a picture, code, a
// video. Each has a few fields. `read` gets them from a part's source and `write` puts them back, leaving the rest alone.
import { scan } from "./blocks.ts";
import { LOCKED, refusal } from "./words.ts";

export type Fields = Record<string, string | string[]>;
export class No extends Error {}

const STRING = '"(?:[^"\\\\]|\\\\.)*"|`[^`]*`';
const NAMED = `"?([\\w-]+)"?=(${STRING})`;
const TAG = /^\{\{([<%])\s*([\w-]+)([\s\S]*?)(\/?)([>%])\}\}/;
const plain = (quoted: string) => (quoted.startsWith("`") ? quoted.slice(1, -1) : quoted.slice(1, -1).replace(/\\(.)/g, "$1"));
function quote(text: string) {
  if (/\{\{|\}\}|\n/.test(text)) throw new No("Leave out {{ and }}, and keep it on one line.");
  return text.includes('"') && !text.includes("`") ? `\`${text}\`` : `"${text.replace(/["\\]/g, "\\$&")}"`;
}
function tag(text: string) {
  const [all, , name, inside] = text.match(TAG)!;
  const named = new Map([...inside.matchAll(new RegExp(NAMED, "g"))].map(([, key, value]) => [key, plain(value)]));
  const listed = [...inside.replace(new RegExp(NAMED, "g"), "").matchAll(new RegExp(STRING, "g"))].map(([value]) => plain(value));
  return { all, name, named, listed };
}
// The same shortcode with some of its values changed. An empty value takes that one out.
function retag(text: string, values: Record<string, string>, listed?: string[]) {
  const { all, name, named, listed: had } = tag(text);
  for (const [key, value] of Object.entries(values)) value ? named.set(key, value) : named.delete(key);
  const [, open, , , slash, close] = text.match(TAG)!;
  const inside = [...(listed ?? had).map(quote), ...[...named].map(([key, value]) => `${key}=${quote(value)}`)];
  return `{{${open} ${[name, ...inside].join(" ")} ${slash}${close}}}${text.slice(all.length)}`;
}

const one = (fields: Fields, name: string) => String(fields[name] ?? "").replace(/\s+/g, " ").trim();
function needed(fields: Fields, name: string, what: string) {
  const text = one(fields, name);
  if (!text) throw new No(`${what} can't be empty.`);
  return text;
}
function time(fields: Fields, optional = false) {
  const text = one(fields, "minutes");
  if (!text && optional) return "";
  const minutes = Number(text);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 90) throw new No("Minutes is a whole number, like 5.");
  return `~${minutes} mins`;
}
const minutes = (text = "") => text.match(/\d+/)?.[0] ?? "";
// Typed paragraphs and lists. Anything else would be hidden formatting.
function body(fields: Fields, name: string) {
  const text = String(fields[name] ?? "").replace(/\r/g, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  if (LOCKED.test(text)) throw new No("Plain words and lists only here. You can add pictures, tables and the rest after.");
  for (const { kind, text: words } of scan(text)) {
    const no = kind === "paragraph" || kind === "list" ? refusal(kind, words) : "Plain words and lists only here.";
    if (no) throw new No(no);
  }
  return text;
}
function words(text: string) {
  const no = refusal("heading", text);
  if (no) throw new No(no);
  return text;
}

// The name of a part's form, and what's in it now. null when it has no fields to change.
export function read(kind: string, text: string): { form: string; fields: Fields } | null {
  if (kind === "image") {
    const [, alt, file] = text.match(/^!\[([^\]]*)\]\(([^()\s]+)/)!;
    return { form: "image", fields: { alt, file } };
  }
  if (kind === "code") {
    const [, language, code] = text.match(/^(?:```|~~~)[ \t]*([\w-]*)[^\n]*\n([\s\S]*?)\n?(?:```|~~~)\s*$/) ?? [];
    return code === undefined ? null : { form: "code", fields: { language, code } };
  }
  if (!["step", "term", "video"].includes(kind)) return null;
  const { name, named, listed } = tag(text);
  const got = (key: string) => named.get(key) ?? "";
  if (name === "define") return listed.length ? { form: "term", fields: { word: listed[0] } } : null;
  if (name === "video") return { form: "video", fields: { video: got("name"), title: got("title") } };
  if (name === "step") return { form: "step", fields: { title: got("title"), place: got("place"), minutes: minutes(got("time")) } };
  if (name === "terms") return { form: "terms", fields: { words: listed } };
  if (name === "question-of-the-day") return { form: name, fields: { question: got("question"), hint: got("hint") } };
  if (name === "code-org") return { form: name, fields: { levels: got("levels"), minutes: minutes(got("time")) } };
  if (name === "game") return { form: name, fields: { game: listed.join("/") } };
  return ["new-unit-journal", "code-org-account"].includes(name) ? { form: name, fields: { minutes: minutes(got("time")) } } : null;
}

// A part's source with these fields, from what it was or new. Throws a No that says what to fix.
export function write(form: string, fields: Fields, was?: string): string {
  if (/youtube\.com|youtu\.be/i.test(JSON.stringify(fields))) throw new No("Lessons never link to YouTube. Ask Claude to put the video on the site.");
  switch (form) {
    case "paragraph":
    case "list":
      return body(fields, "text") || no("It needs some words.");
    case "heading":
      return `### ${words(needed(fields, "text", "The heading"))}`;
    case "question":
      return `### ${words(needed(fields, "question", "The question"))}\n{{< collapse >}}\n\n${body(fields, "answer") || no("The answer can't be empty.")}\n\n{{</ collapse >}}`;
    case "table":
      return "| New | New |\n|---|---|\n|  |  |\n|  |  |";
    case "code": {
      const language = one(fields, "language");
      const typed = String(fields.code ?? "").replace(/\r/g, "");
      const code = was ? typed : typed.replace(/\n+$/, "");
      if (!code.trim()) throw new No("The code can't be empty.");
      if (!/^[\w-]*$/.test(language) || /^\s*(```|~~~)|\{\{[<%]/m.test(code)) throw new No("The code can't have ``` or {{< in it.");
      const kept = was?.match(/^(?:```|~~~)[ \t]*([\w-]*)([^\n]*)/);
      return `\`\`\`${language}${kept?.[1] === language ? kept[2] : ["js", "css", "html"].includes(language) ? " {linenos=table}" : ""}\n${code}\n\`\`\``;
    }
    case "image": {
      const alt = needed(fields, "alt", "What the picture shows");
      const file = one(fields, "file");
      if (!/^\/[\w./-]+\.(svg|png|jpe?g|webp|gif)$/i.test(file) || file.includes("..")) throw new No("Choose a picture first.");
      if (/[[\]<>\\]|\{\{/.test(alt) && !was?.startsWith(`![${alt}]`)) throw new No("Describe the picture in plain words, with no brackets.");
      return `![${alt}](${file}${was?.match(/ "[^"]*"\)\s*$/)?.[0].trimEnd() ?? ")"}`;
    }
    case "term":
      return `{{% define ${quote(needed(fields, "word", "The word"))} %}}`;
    case "video": {
      const values = { name: needed(fields, "video", "The video"), title: needed(fields, "title", "The title") };
      if (!/^[\w-]+$/.test(values.name)) throw new No("Choose a video first.");
      return was ? retag(was, values) : `{{< video name=${quote(values.name)} title=${quote(values.title)} >}}`;
    }
    case "step": {
      const place = one(fields, "place");
      if (!/^(game|journal|code)( (game|journal|code))?$/.test(place)) throw new No("Choose where they do it.");
      const values = { place, time: time(fields), title: needed(fields, "title", "The title") };
      if (was) return retag(was, values);
      return `{{< step place=${quote(place)} time=${quote(values.time)} title=${quote(values.title)} >}}\n${body(fields, "text") || no("Say what to do.")}\n{{< /step >}}`;
    }
    case "terms": {
      const list = [fields.words ?? []].flat().map((word) => word.trim()).filter(Boolean);
      if (!list.length) throw new No("Choose at least one word.");
      return was ? retag(was, {}, list) : `{{< terms ${list.map(quote).join(" ")} />}}`;
    }
    case "question-of-the-day": {
      const values = { question: needed(fields, "question", "The question"), hint: one(fields, "hint") };
      return retag(was ?? "{{< question-of-the-day >}}", values);
    }
    case "code-org": {
      const levels = one(fields, "levels").replace("–", "-").replace(/\s/g, "");
      if (levels && !/^\d+(-\d+)?$/.test(levels)) throw new No("Levels look like 3-5, or leave it empty for all of them.");
      return retag(was ?? "{{< code-org />}}", { levels, time: time(fields, true) });
    }
    case "game": {
      const [game, level] = one(fields, "game").split("/");
      if (![game, level ?? "a"].every((name) => /^[\w-]+$/.test(name))) throw new No("Choose a game first.");
      return retag(was ?? "{{< game >}}", {}, level ? [game, level] : [game]);
    }
    case "new-unit-journal":
    case "code-org-account":
      return retag(was ?? `{{< ${form} >}}`, { time: time(fields, true) });
  }
  throw new No("This editor can't write that yet.");
}
function no(why: string): never {
  throw new No(why);
}
