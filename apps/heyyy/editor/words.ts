// Turns a block's Markdown into something ProseMirror can edit, and back. A block only opens for editing when it comes
// back exactly as it was, so saving never reformats words nobody touched.
import MarkdownIt from "markdown-it";
import { MarkdownParser, MarkdownSerializer } from "prosemirror-markdown";
import { Fragment, type Node, Schema } from "prosemirror-model";
import type { Kind } from "./blocks.ts";

export const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*", parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0] },
    bullet_list: {
      group: "block",
      content: "list_item+",
      attrs: { tight: { default: true }, markup: { default: "-" } },
      parseDOM: [{ tag: "ul" }],
      toDOM: () => ["ul", 0],
    },
    ordered_list: {
      group: "block",
      content: "list_item+",
      attrs: { tight: { default: true }, order: { default: 1 }, markup: { default: "." } },
      parseDOM: [{ tag: "ol" }],
      toDOM: (node) => (node.attrs.order === 1 ? ["ol", 0] : ["ol", { start: node.attrs.order }, 0]),
    },
    list_item: { content: "paragraph block*", defining: true, parseDOM: [{ tag: "li" }], toDOM: () => ["li", 0] },
    hard_break: { group: "inline", inline: true, selectable: false, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
    text: { group: "inline" },
  },
  marks: {
    link: {
      attrs: { href: {}, title: { default: null } },
      inclusive: false,
      parseDOM: [{ tag: "a[href]", getAttrs: (dom) => ({ href: (dom as unknown as { getAttribute(name: string): string }).getAttribute("href") }) }],
      toDOM: (mark) => ["a", { href: mark.attrs.href }, 0],
    },
    em: { attrs: { markup: { default: "_" } }, parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
    strong: { attrs: { markup: { default: "**" } }, parseDOM: [{ tag: "strong" }, { tag: "b" }], toDOM: () => ["strong", 0] },
    code: { parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] },
  },
});

interface Token {
  type: string;
  hidden: boolean;
  markup: string;
  attrGet(name: string): string | number | null;
}
const tight = (tokens: Token[], i: number) => {
  while (++i < tokens.length) if (tokens[i].type !== "list_item_open") return tokens[i].hidden;
  return true;
};
const parser = new MarkdownParser(schema, new MarkdownIt("commonmark", { html: false }), {
  paragraph: { block: "paragraph" },
  list_item: { block: "list_item" },
  bullet_list: { block: "bullet_list", getAttrs: (token, tokens, i) => ({ tight: tight(tokens, i), markup: token.markup }) },
  ordered_list: {
    block: "ordered_list",
    getAttrs: (token, tokens, i) => ({ tight: tight(tokens, i), order: Number(token.attrGet("start") ?? 1), markup: token.markup }),
  },
  hardbreak: { node: "hard_break" },
  em: { mark: "em", getAttrs: (token) => ({ markup: token.markup }) },
  strong: { mark: "strong", getAttrs: (token) => ({ markup: token.markup }) },
  link: { mark: "link", getAttrs: (token) => ({ href: token.attrGet("href"), title: token.attrGet("title") }) },
  code_inline: { mark: "code", noCloseToken: true },
});
// A line break inside a paragraph stays one, instead of becoming a space.
(parser as unknown as { tokenHandlers: Record<string, (state: { addText(text: string): void }) => void> }).tokenHandlers.softbreak = (state) => state.addText("\n");

// `indent` is how far a list's inner lines go in; `escape` puts a \ before characters Markdown would read as formatting.
const wrap = (mark: { attrs: { markup?: string } }) => mark.attrs.markup!;
const serializer = (indent: number, escape: boolean) =>
  new MarkdownSerializer(
    {
      paragraph: (state, node) => (state.renderInline(node), state.closeBlock(node)),
      bullet_list: (state, node) => state.renderList(node, " ".repeat(indent), () => `${node.attrs.markup} `),
      ordered_list: (state, node) => state.renderList(node, " ".repeat(indent), (i) => `${node.attrs.order + i}${node.attrs.markup} `),
      list_item: (state, node) => state.renderContent(node),
      hard_break: (state, node, parent, index) => {
        for (let i = index + 1; i < parent.childCount; i++) if (parent.child(i).type !== node.type) return state.write("\\\n");
      },
      text: (state, node) => state.text(node.text!, escape),
    },
    {
      em: { open: (_, mark) => wrap(mark), close: (_, mark) => wrap(mark), mixable: true, expelEnclosingWhitespace: true },
      strong: { open: (_, mark) => wrap(mark), close: (_, mark) => wrap(mark), mixable: true, expelEnclosingWhitespace: true },
      link: {
        open: "[",
        close: (_, mark) => `](${mark.attrs.href}${mark.attrs.title ? ` "${mark.attrs.title.replaceAll('"', '\\"')}"` : ""})`,
        mixable: true,
      },
      code: { open: "`", close: "`", escape: false },
    },
  );

function parse(kind: Kind, text: string): Node | null {
  if (kind === "summary" || !text) return schema.node("paragraph", null, text ? [schema.text(text)] : []);
  try {
    const doc = parser.parse(text);
    const list = doc.firstChild?.type.name.endsWith("_list");
    return doc.childCount === 1 && (kind === "list") === list ? doc.firstChild : null;
  } catch {
    return null;
  }
}

// The words as Markdown, with a \ only where leaving it out would change what they mean. null when they can't be written.
export function toMarkdown(kind: Kind, node: Node, indent: number): string | null {
  if (kind === "summary") return node.textContent;
  for (const escape of [false, true]) {
    let text = serializer(indent, escape).serialize(schema.node("doc", null, [node]));
    // In a table, a | would start the next cell.
    if (kind === "cell") text = text.replace(/(?<!\\)\|/g, "\\|").replaceAll("\n", " ");
    if (parse(kind, text)?.eq(node)) return text;
  }
  return null;
}

// Without the spaces that typing leaves at the ends of a line, which Markdown drops.
export function tidy(node: Node): Node {
  if (!node.isTextblock) return node.copy(Fragment.from(node.children.map(tidy)));
  let { content } = node;
  const spaces = (text: string | undefined, where: RegExp) => text?.match(where)?.[0].length ?? 0;
  content = content.cut(spaces(content.firstChild?.text, /^\s+/));
  return node.copy(content.cut(0, content.size - spaces(content.lastChild?.text, /\s+$/)));
}

// Things these words can hold that the editor doesn't know yet.
export const LOCKED = /\{\{|!\[|<\/?[a-z!]|\[\^|:[a-z][a-z0-9_+-]*:|\{[#.]/i;

// What to edit, and the indent its lists use. null when the block can't be edited here yet.
export function open(kind: Kind, text: string): { node: Node; indent: number } | null {
  if (kind !== "summary" && LOCKED.test(text)) return null;
  const node = parse(kind, text);
  if (!node) return null;
  for (const indent of [2, 4, 3]) if (toMarkdown(kind, node, indent) === text) return { node, indent };
  return null;
}

// Why these words can't be saved, or null when they can.
export function refusal(kind: Kind, text: string): string | null {
  if (!text.trim()) return kind === "cell" ? null : "This one can't be left empty.";
  if (/youtube\.com|youtu\.be/i.test(text)) return "Lessons never link to YouTube. Ask Claude to put the video on the site.";
  if (/\]\(\s*(javascript|data):/i.test(text)) return "That link isn't a web address.";
  if (["summary", "heading", "cell"].includes(kind) ? text.includes("\n") : false) return "This has to stay on one line.";
  if (!open(kind, text)) return "It has something this editor can't write yet, like {{ }} or HTML.";
  return null;
}
