// Tap anything on the page to change it (#1133). The server adds this to every page it shows. Words open in place, one block
// at a time; a table's cells too; a step, a picture and the like open a form. A + adds after each block, and ⋯ moves,
// copies, cuts and deletes. Each change goes to the server on its own, and can be undone.
import { baseKeymap, chainCommands, toggleMark } from "prosemirror-commands";
import { history, redo, redoDepth, undo, undoDepth } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { DOMSerializer, type Node as Words } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem } from "prosemirror-schema-list";
import { type Command, EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import type { Adds, Kind } from "./blocks.ts";
import type { Choices, Described } from "./serve.ts";
import type { TableAct } from "./tables.ts";
import { button, type Choice, choiceGrid, type Field, form, ICONS, make, matching, row, sheet, type Values } from "./ui.ts";
import { open, schema, tidy, toMarkdown } from "./words.ts";

type Block = Described["blocks"][number];
interface Editing {
  view: EditorView;
  element: HTMLElement;
  html: string;
  block: Block;
  indent: number;
  // New words that aren't in the file yet: what they go after, by its name when they're saved.
  after?: () => string;
  where?: Where;
}
// Where something new goes: after a block, above it, or above a question's answer.
type Where = "" | "before" | "look";

const blocks = new Map<string, Block>();
let editing: Editing | null = null;
let on = false;
let saving = Promise.resolve();
let waiting = 0;
let leaving = false;
// Something was added or taken out, so the page has to load again to show it.
let stale = false;

// What would undo each of this page's changes, newest last, sealed by the server. Kept until the tab closes.
type Way = "undo" | "redo";
const PAST = `tap-to-edit-past:${location.pathname}`;
const past = JSON.parse(sessionStorage.getItem(PAST) ?? '{"undo":[],"redo":[]}') as Record<Way, string[]>;
function remember() {
  sessionStorage.setItem(PAST, JSON.stringify(past));
  show();
}

// The controls: a pencil in the corner that turns editing on, and a bar of tools while some words are open.
const root = make("div");
root.id = "tap-to-edit";
const pencil = button(ICONS.pencil, "Edit this page", () => setOn(!on));
pencil.className = "pencil";
const undoSave = button(ICONS.undo, "Undo the last change", () => step("undo"));
const redoSave = button(ICONS.redo, "Redo the last change", () => step("redo"));
const saves = row("saves", undoSave, redoSave);
const corner = row("corner", saves, pencil);
const message = make("div", "message");
message.setAttribute("role", "status");
const undoTyping = button(ICONS.undo, "Undo", () => run(undo));
const redoTyping = button(ICONS.redo, "Redo", () => run(redo));
const bold = button(ICONS.bold, "Bold", () => run(toggleMark(schema.marks.strong)));
const italic = button(ICONS.italic, "Italic", () => run(toggleMark(schema.marks.em)));
const link = button(ICONS.link, "Link", () => {
  linking = true;
  show();
  address.focus();
  address.select();
});
const more = button(ICONS.more, "Move, copy, delete and more", () => showMore());
const cancel = button(ICONS.close, "Cancel this edit", () => giveUp());
const save = button(ICONS.check, "Save these words", () => commit());
save.className = "save";
const tools = row("tools", more, undoTyping, redoTyping, bold, italic, link, cancel, save);
tools.setAttribute("role", "toolbar");
tools.setAttribute("aria-label", "Change these words");

// A link's address: shown when you tap a link, or when you make a new one.
const address = make("input");
address.type = "text";
address.autocapitalize = "off";
address.autocomplete = "off";
address.spellcheck = false;
address.placeholder = "Paste a link, or type a word";
address.setAttribute("aria-label", "Where the link goes");
const setLink = button(ICONS.check, "Use this link", () => applyLink());
const openLink = button(ICONS.open, "Open this link in a new tab", () => window.open(toAddress(address.value), "_blank", "noopener"));
const removeLink = button(ICONS.unlink, "Remove this link, keep the words", () => applyLink(""));
const links = row("links", address, setLink, openLink, removeLink);
// Typing a name instead of an address finds the site's own pages and words.
const found = make("div", "found");
address.addEventListener("input", () => show());
address.addEventListener("keydown", (event) => {
  if (event.key === "Enter") applyLink();
  else if (event.key === "Escape") stopLinking();
  else return;
  event.preventDefault();
});
const bar = row("bar", found, links, tools);
root.append(corner, message, bar);
let linking = false;
let fading = 0;

// Says something for a moment, or until the next thing when it went wrong.
function say(text: string, bad = false) {
  clearTimeout(fading);
  message.textContent = text;
  message.classList.toggle("bad", bad);
  if (text && text !== SAVING) fading = window.setTimeout(() => say(""), bad ? 6000 : 2500);
}
const SAVING = "Saving…";

function show() {
  root.classList.toggle("is-open", !!editing);
  bar.hidden = !editing;
  corner.hidden = !!editing;
  // Greyed out when there's nothing to undo, but still there, so the buttons never move.
  const can = (each: HTMLElement, yes: boolean) => each.setAttribute("aria-disabled", String(!yes));
  saves.hidden = !on || !(past.undo.length || past.redo.length);
  can(undoSave, !!past.undo.length);
  can(redoSave, !!past.redo.length);
  if (!editing) return;
  const { state } = editing.view;
  can(undoTyping, undoDepth(state) > 0);
  can(redoTyping, redoDepth(state) > 0);
  const plain = editing.block.kind === "summary";
  more.hidden = !!editing.after;
  for (const each of [bold, italic, link]) each.hidden = plain;
  // A question is bold already.
  bold.hidden ||= editing.block.kind === "heading";
  const active = (name: string) => {
    const { from, to, empty, $from } = state.selection;
    const type = schema.marks[name];
    return empty ? !!type.isInSet(state.storedMarks ?? $from.marks()) : state.doc.rangeHasMark(from, to, type);
  };
  bold.setAttribute("aria-pressed", String(active("strong")));
  italic.setAttribute("aria-pressed", String(active("em")));
  const here = linkAt(state);
  if (document.activeElement !== address) address.value = here?.href ?? "";
  links.hidden = plain || !(here || linking);
  link.setAttribute("aria-pressed", String(!!here));
  link.hidden ||= !links.hidden;
  const typed = address.value.trim();
  const pages = links.hidden || !typed || typed === here?.href || /^(https?:|mailto:|[/#])|\.\w/i.test(typed) ? [] : matching([...(choices?.words ?? []), ...(choices?.links ?? [])], typed, 4);
  found.hidden = !pages.length;
  found.replaceChildren(
    ...pages.map(({ title, url }) => {
      const page = button("", title, () => applyLink(url));
      page.textContent = title;
      return page;
    }),
  );
  setLink.hidden = !address.value.trim() || address.value.trim() === here?.href;
  openLink.hidden = removeLink.hidden = !here || !setLink.hidden;
}
function setOn(value: boolean) {
  on = value;
  // Stays on from page to page, until the pencil is tapped again.
  sessionStorage.setItem("tap-to-edit", on ? "on" : "");
  document.documentElement.classList.toggle("tap-to-edit-on", on);
  pencil.innerHTML = on ? ICONS.check : ICONS.pencil;
  pencil.classList.toggle("is-on", on);
  pencil.setAttribute("aria-label", on ? "Stop editing" : "Edit this page");
  pencil.title = on ? "Stop editing" : "Edit this page";
  dress();
  show();
}

function run(command: Command) {
  if (!editing) return;
  command(editing.view.state, editing.view.dispatch, editing.view);
  editing.view.focus();
}

// The whole link the cursor is in or beside, or that the selection starts in.
function linkAt(state: EditorState): { href: string; from: number; to: number } | null {
  const { $from, from } = state.selection;
  const type = schema.marks.link;
  const start = $from.start();
  let found: { href: string; from: number; to: number } | null = null;
  $from.parent.forEach((node, offset) => {
    const mark = type.isInSet(node.marks);
    const at = start + offset;
    if (!mark || at > from + (state.selection.empty ? 0 : 1)) return;
    const href = mark.attrs.href as string;
    // A link with bold in it is several pieces side by side.
    if (found && found.to === at && found.href === href) found.to = at + node.nodeSize;
    else if (!found || found.to < from) found = { href, from: at, to: at + node.nodeSize };
  });
  const link = found as { href: string; from: number; to: number } | null;
  if (!link || link.to < from) return null;
  // The rest of the link, past the cursor.
  $from.parent.forEach((node, offset) => {
    if (start + offset === link.to && type.isInSet(node.marks)?.attrs.href === link.href) link.to += node.nodeSize;
  });
  return link;
}
// With nothing selected, a new link goes on the word at the cursor.
function wordAt(state: EditorState) {
  const { from, to, empty, $from } = state.selection;
  if (!empty) return { from, to };
  const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, " ");
  const left = text.slice(0, $from.parentOffset).match(/\S*$/)![0];
  const word = left + text.slice($from.parentOffset).match(/^\S*/)![0];
  // The word, without the full stop after it.
  return { from: from - left.length, to: from - left.length + word.replace(/[.,;:!?]+$/, "").length };
}
const toAddress = (typed: string) => {
  const text = typed.trim();
  return /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(text) ? `https://${text}` : text;
};
function applyLink(typed = address.value): boolean {
  const refuse = (why: string) => (say(why, true), false);
  if (!editing) return false;
  const { view } = editing;
  const type = schema.marks.link;
  const here = linkAt(view.state);
  const { from, to } = here ?? wordAt(view.state);
  const href = toAddress(typed);
  if (from === to) return refuse("Put the cursor on a word first");
  if (/youtube\.com|youtu\.be/i.test(href)) return refuse("Lessons never link to YouTube");
  if (href && !/^(https?:\/\/|mailto:|\/|#)\S+$/i.test(href)) return refuse("That isn't a link, or a page here");
  const change = view.state.tr.removeMark(from, to, type);
  if (href) change.addMark(from, to, type.create({ href }));
  view.dispatch(change);
  stopLinking();
  return true;
}
function stopLinking() {
  linking = false;
  editing?.view.focus();
  address.blur();
  editing?.view.focus();
  show();
}
const addLink: Command = () => (link.click(), true);
// Return adds an item in a list, and a new paragraph after a paragraph. Anywhere else it saves.
const enter: Command = (state, dispatch) => {
  if (!editing) return false;
  const { block, element, view, after } = editing;
  if (block.kind === "list") {
    const { $from } = state.selection;
    if (!$from.parent.content.size) {
      if ($from.depth > 2) return liftListItem(schema.nodes.list_item)(state, dispatch);
      // Return on an empty last item leaves the list, with a new paragraph.
      if ($from.index(0) === state.doc.childCount - 1 && state.doc.childCount > 1 && block.adds.includes("paragraph")) {
        view.dispatch(state.tr.delete($from.before(1), $from.after(1)));
        if (commit(true)) draft("paragraph", element, () => element.dataset.edit!, block.adds);
      }
      return true;
    }
    return splitListItem(schema.nodes.list_item)(state, dispatch);
  }
  if (block.kind !== "paragraph" || !block.adds.includes("paragraph")) return commit(), true;
  const { from, to } = state.selection;
  if (after && !state.doc.content.size) return true;
  if (!from) return commit(), true;
  // Words after the cursor go to the new paragraph.
  const rest = state.doc.slice(to).content;
  view.dispatch(state.tr.delete(from, state.doc.content.size));
  if (commit(true)) draft("paragraph", element, () => element.dataset.edit!, block.adds, schema.node("paragraph", null, rest));
  return true;
};
// An empty new paragraph goes away with Backspace.
const backspace: Command = (state) => (editing?.after && !state.doc.textContent ? (giveUp(), true) : false);

// Which element shows which block, from the comments the server put in the page: the next one of its kind. It isn't always
// beside its comment, because the site wraps a lesson's questions in a list after Hugo writes them.
const COMMENT = /^edit:(\w+):(.+)$/;
const TAGS: Partial<Record<Kind, string>> = {
  heading: "h1,h2,h3,h4,h5,h6",
  list: "ul,ol",
  paragraph: "p",
  table: "table",
  code: ".highlight,pre",
  image: "p:has(> img),img",
  step: "li.step",
  term: "blockquote",
  video: "figure",
  figure: "figure",
};
function marked(root: Document) {
  const found: { comment: Node; id: string; element: HTMLElement | null }[] = [];
  const walker = root.createTreeWalker(root.body, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_ELEMENT);
  let wanted = "";
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const [, kind, id] = (node.nodeType === Node.COMMENT_NODE && node.nodeValue!.match(COMMENT)) || [];
    if (kind) {
      found.push({ comment: node, id, element: null });
      wanted = TAGS[kind as Kind] ?? "";
    } else if (wanted && node instanceof Element && !node.closest(".tap-to-edit-new") && node.matches(wanted)) {
      found.at(-1)!.element = node as HTMLElement;
      wanted = "";
    }
  }
  return found;
}
function connect() {
  for (const { id, element } of marked(document)) if (element) element.dataset.edit = id;
}
const named = (id: string) => [...document.querySelectorAll<HTMLElement>("[data-edit]")].find((each) => each.dataset.edit === id);
const fileOf = (id: string) => id.slice(0, id.lastIndexOf("#"));
let choices: Choices | null = null;
let days = 1;
let shownFile = "";
async function load() {
  connect();
  const files = new Set(marked(document).map(({ id }) => fileOf(id)));
  shownFile = files.size === 1 ? [...files][0] : "";
  for (const file of files) {
    const answer = await fetch(`/_edit/blocks?file=${encodeURIComponent(file)}`);
    if (!answer.ok) continue;
    const page = (await answer.json()) as Described;
    days = page.days;
    for (const block of page.blocks) {
      const id = `${file}#${block.id}`;
      blocks.set(id, block);
      if (block.kind === "summary" && files.size === 1) document.querySelector<HTMLElement>("p.goal")?.setAttribute("data-edit", id);
      if (block.cell) {
        const table = named(`${file}#${page.blocks[block.cell.table].id}`);
        (table as HTMLTableElement | undefined)?.rows[block.cell.row]?.cells[block.cell.column]?.setAttribute("data-edit", id);
      }
    }
  }
  dress();
}

// Puts a + after each block that can have something after it, and marks the ones with a note for Claude.
function dress() {
  for (const each of document.querySelectorAll(".tap-to-edit-add, .tap-to-edit-total")) each.remove();
  for (const each of document.querySelectorAll("[data-tap-to-edit-note]")) each.removeAttribute("data-tap-to-edit-note");
  if (!on) return;
  if (!choices) void fetch("/_edit/choices").then(async (answer) => answer.ok && (choices = await answer.json()));
  for (const { comment, id, element } of marked(document)) {
    const block = blocks.get(id);
    if (!block) continue;
    if (block.note && element) element.dataset.tapToEditNote = block.note;
    if (!block.adds.length) continue;
    const after = block.kind === "empty" ? comment : element && last(element, block);
    if (!after) continue;
    const now = () => comment.nodeValue!.match(COMMENT)![2];
    if (block.first && element) element.before(plusFor(block, element, now, "before"));
    if (block.look && element) element.after(plusFor({ ...block, adds: LOOK }, element, now, "look"));
    after.parentNode!.insertBefore(plusFor(block, after, now), after.nextSibling);
  }
  total();
}
function plusFor(block: Block, beside: Node, id: () => string, where: Where = "") {
  const plus = button(ICONS.plus, where === "look" ? "Add above answer" : nameOf(block), () => showAdd(plus, id, block.adds, where));
  // Two can be close together: one inside the answer, and one for the next question.
  const what = block.adds.includes("step") ? "Step" : block.adds.includes("question") ? "Question" : where === "look" ? "Above answer" : "";
  if (what) plus.append(make("span", "", what));
  const holder = beside.parentNode!.nodeName === "OL" ? make("li", "tap-to-edit-add") : make("div", "tap-to-edit-add");
  holder.append(plus);
  return holder;
}
// The same as in blocks.ts, which needs Node.
const LOOK: Adds[] = ["image", "table", "code", "video"];
const nameOf = (block: Block) => (block.adds.includes("step") ? "Add a step here" : block.adds.includes("question") ? "Add a question here" : "Add something here");
// A question's + goes after its answer.
function last(element: HTMLElement, block: Block): HTMLElement {
  if (block.kind !== "heading" || !block.look) return element;
  const idea = element.closest<HTMLElement>("li.idea");
  if (idea) return idea;
  let end: Element = element;
  while (end.nextElementSibling && !end.nextElementSibling.matches("h1,h2,h3")) end = end.nextElementSibling;
  return end as HTMLElement;
}
// The steps' minutes, beside the assignment they fill: about 35 a class day (root ADR 0025).
function total() {
  const times = [...document.querySelectorAll(".path .step-time")].map((each) => Number(each.textContent!.match(/\d+/)?.[0] ?? 0));
  const path = document.querySelector(".path:has(.step)");
  if (!times.length || !path || !document.querySelector("p.goal")) return;
  const sum = times.reduce((all, each) => all + each, 0);
  const room = make("p", "tap-to-edit-total", `${sum} of about ${35 * days} minutes`);
  room.classList.toggle("over", sum > 40 * days);
  path.before(room);
}

function start(element: HTMLElement, x: number, y: number) {
  const id = element.dataset.edit!;
  const block = blocks.get(id);
  const words = block && open(block.kind, block.text);
  if (!block) return say("One moment, then tap it again");
  if (!words) return showMore(element, "It has something the editor can't change yet.");
  edit(element, block, words.node, words.indent);
  const at = editing!.view.posAtCoords({ left: x, top: y });
  if (at) editing!.view.dispatch(editing!.view.state.tr.setSelection(TextSelection.near(editing!.view.state.doc.resolve(at.pos))));
  show();
}

function edit(element: HTMLElement, block: Block, words: Words, indent: number, after?: () => string, where: Where = "") {
  const html = element.innerHTML;
  const { nodes } = schema;
  const view = new EditorView(
    { mount: element },
    {
      state: EditorState.create({
        doc: words,
        plugins: [
          history(),
          keymap({
            Enter: enter,
            Backspace: backspace,
            Escape: () => (giveUp(), true),
            "Mod-Enter": () => (commit(), true),
            "Mod-s": () => (commit(), true),
            "Mod-z": undo,
            "Mod-y": redo,
            "Shift-Mod-z": redo,
            "Mod-b": (state, dispatch) => !!bold.hidden || toggleMark(schema.marks.strong)(state, dispatch),
            "Mod-i": toggleMark(schema.marks.em),
            "Mod-k": addLink,
            Tab: chainCommands(sinkListItem(nodes.list_item), () => true),
            "Shift-Tab": (state, dispatch) => (state.selection.$from.depth > 2 ? liftListItem(nodes.list_item)(state, dispatch) : true),
          }),
          keymap(baseKeymap),
        ],
      }),
      handlePaste: (_, event) => pasteLines(event),
      dispatchTransaction(change) {
        view.updateState(view.state.apply(change));
        show();
      },
    },
  );
  element.classList.add("tap-to-edit-open");
  element.setAttribute("aria-label", "Editing these words");
  editing = { view, element, html, block, indent, after, where };
  view.focus();
  show();
}

// New words, typed in place. They're only in the page until they're saved, and go away if they stay empty.
function draft(kind: "paragraph" | "list" | "heading", beside: ChildNode, after: () => string, adds: Adds[], words?: Words, ordered = false, where: Where = "") {
  const element = make(kind === "paragraph" ? "p" : kind === "heading" ? "h3" : ordered ? "ol" : "ul", "tap-to-edit-new");
  beside.after(element);
  const { nodes } = schema;
  const empty = kind === "list" ? (ordered ? nodes.ordered_list : nodes.bullet_list).create(null, nodes.list_item.create(null, nodes.paragraph.create())) : nodes.paragraph.create();
  const block = { id: "", kind, text: "", stays: true, adds, look: false, first: false, up: false, down: false, part: null } as Block;
  edit(element, block, words ?? empty, 2, after, where);
  if (kind === "list") editing!.view.dispatch(editing!.view.state.tr.setSelection(TextSelection.atEnd(editing!.view.state.doc)));
  element.scrollIntoView({ block: "nearest", behavior: "instant" });
  show();
}

// Several pasted paragraphs become several paragraphs, instead of one long one.
function pasteLines(event: ClipboardEvent) {
  if (!editing || editing.block.kind !== "paragraph" || !editing.block.adds.includes("paragraph")) return false;
  const lines = (event.clipboardData?.getData("text/plain") ?? "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  const { view, element } = editing;
  view.dispatch(view.state.tr.insertText(lines[0]));
  if (!commit()) return true;
  let id = () => element.dataset.edit!;
  for (const line of lines.slice(1)) {
    const text = toMarkdown("paragraph", schema.node("paragraph", null, [schema.text(line)]), 2) ?? line;
    const before = id;
    let made = "";
    id = () => made;
    queue(async () => {
      try {
        const done = await act(before(), { do: "add", form: "paragraph", fields: { text } });
        made = done.id;
        changed(done.back);
        await refresh(null, "Pasted", done.id);
      } catch (error) {
        failed(reason(error), text);
      }
    });
  }
  return true;
}

// Closes the open block. With no `html` it goes back to how it was, and new words go away.
function close(html?: string) {
  if (!editing) return;
  const { view, element, html: before, after } = editing;
  editing = null;
  linking = false;
  view.destroy();
  if (after && html === undefined) element.remove();
  element.innerHTML = html ?? before;
  element.classList.remove("tap-to-edit-open", "ProseMirror", "ProseMirror-focused");
  for (const name of ["contenteditable", "translate", "aria-label"]) element.removeAttribute(name);
  show();
}

function giveUp(more = false) {
  close();
  if (!more) settle();
}

// Loads the page again once nothing is open or saving, when a block came or went meanwhile.
function settle() {
  if (stale && !waiting && !editing && !document.querySelector("dialog[open]")) reload("");
}
document.addEventListener("close", settle, true);

// Saves the open words. false when they have to change first. `more` is when something else opens straight after.
function commit(more = false): boolean {
  if (!editing) return true;
  // An address typed but not set yet counts too.
  if (!links.hidden && !setLink.hidden && !applyLink()) return false;
  const { view, element, block, indent, html, after, where } = editing;
  const empty = !view.state.doc.textContent.trim();
  if (empty && after) return giveUp(more), true;
  if (empty && !block.stays) return remove(), true;
  const words = tidy(view.state.doc);
  const text = toMarkdown(block.kind, words, indent);
  if (text === block.text) return giveUp(more), true;
  if (text === null) return say("These words can't be saved like this. Try undoing the last change.", true), false;
  const shown = make("div");
  shown.append(DOMSerializer.fromSchema(schema).serializeFragment(words.content));
  close(shown.innerHTML);
  if (after) {
    queue(async () => {
      try {
        const { id, back } = await act(after(), { do: "add", form: block.kind, fields: { text }, where });
        element.dataset.edit = id;
        changed(back);
        stale = true;
        await refresh(null, "Added", id);
      } catch (error) {
        element.remove();
        failed(reason(error), text);
      }
    });
    return true;
  }
  // Tapping these words again before they're saved opens the new ones.
  const was = block.text;
  block.text = text;
  queue(async () => {
    try {
      // An earlier save can have renamed this block, so its name is read now.
      const { id, back } = await act(element.dataset.edit!, { do: "words", text });
      changed(back);
      await refresh(element, "Saved");
      if (stale) element.dataset.edit = id;
    } catch (error) {
      block.text = was;
      if (editing?.element !== element) element.innerHTML = html;
      failed(reason(error), text);
    }
  });
  return true;
}

// Takes a whole block out of the page.
function remove(element = editing?.element) {
  if (!element) return;
  const block = blocks.get(element.dataset.edit!);
  close();
  element.classList.add("tap-to-edit-gone");
  queue(async () => {
    try {
      const { back } = await act(element.dataset.edit!, { do: "delete" });
      changed(back);
      stale = true;
      await refresh(null, block?.kind === "heading" ? "Deleted, with everything under it" : "Deleted");
    } catch (error) {
      element.classList.remove("tap-to-edit-gone");
      say(reason(error), true);
    }
  });
}

// One change to a block that the page then loads again to show.
function change(id: () => string, what: object, done: string) {
  queue(async () => {
    try {
      const made = await act(id(), what);
      changed(made.back);
      stale = true;
      await refresh(null, done, made.id);
    } catch (error) {
      say(reason(error), true);
    }
  });
}

// What was copied last, on any page of the site.
const COPIED = "tap-to-edit-copied";
interface Copied {
  kind: string;
  copied: string;
  about: string;
}
const clipboard = () => JSON.parse(localStorage.getItem(COPIED) ?? "null") as Copied | null;
async function copy(element: HTMLElement, cut = false) {
  await saving;
  try {
    const id = element.dataset.edit!;
    const got = await post<Copied>("/_edit/copy", { file: fileOf(id), id: id.slice(fileOf(id).length + 1) });
    const about = (element.matches("li.step") ? element.querySelector("h3") : element)?.textContent!.replace(/#$/, "").trim().slice(0, 40) || KINDS[got.kind] || "";
    localStorage.setItem(COPIED, JSON.stringify({ ...got, about }));
    if (cut) remove(element);
    else say("Copied. Tap a + to paste it");
  } catch (error) {
    say(reason(error), true);
  }
}
const KINDS: Record<string, string> = { image: "a picture", table: "a table", code: "code", video: "a video", term: "a word", step: "a step" };

// Everything to do with a whole block.
function showMore(element = editing?.element, why = "") {
  if (!element) return;
  if (!commit(true)) return;
  const id = () => element.dataset.edit!;
  const block = blocks.get(id());
  if (!block) return;
  const table = block.cell && element.closest("table");
  const whole = table ? blocks.get(table.dataset.edit!) : block;
  const target = table ?? element;
  const parts: HTMLElement[] = why ? [make("p", "", why)] : [];
  if (table) {
    const shape = (act: TableAct, done: string) => () => change(id, { do: "table", act }, done);
    const { row } = block.cell!;
    parts.push(
      choiceGrid([
        { icon: ICONS.plus, name: "Row below", act: shape("row-add", "Added") },
        { icon: ICONS.plus, name: "Column after", act: shape("column-add", "Added") },
        { icon: ICONS.up, name: "Row up", act: shape("row-up", "Moved"), off: row < 2 },
        { icon: ICONS.down, name: "Row down", act: shape("row-down", "Moved"), off: !row || row === (table as HTMLTableElement).rows.length - 1 },
        { icon: ICONS.trash, name: "Delete row", act: shape("row-delete", "Deleted"), off: !row, bad: true },
        { icon: ICONS.trash, name: "Delete column", act: shape("column-delete", "Deleted"), bad: true },
      ]),
      make("h3", "", "Whole table"),
    );
  }
  if (whole) parts.push(wholeGrid(target, whole));
  sheet(table ? "Table" : block.kind === "heading" && block.look ? "Question and answer" : "This block", ...parts);
}
function wholeGrid(element: HTMLElement, block: Block) {
  const id = () => element.dataset.edit!;
  const all: Choice[] = [];
  if (block.look) all.push({ icon: ICONS.image, name: "Add above the answer", act: () => showAdd(element, id, LOOK, "look") });
  if (!block.stays) {
    all.push(
      { icon: ICONS.up, name: "Move up", act: () => change(id, { do: "move", by: -1 }, "Moved"), off: !block.up },
      { icon: ICONS.down, name: "Move down", act: () => change(id, { do: "move", by: 1 }, "Moved"), off: !block.down },
      { icon: ICONS.copy, name: "Copy", act: () => void copy(element) },
      { icon: ICONS.cut, name: "Cut", act: () => void copy(element, true) },
    );
  }
  all.push({ icon: ICONS.note, name: block.note ? "Change note" : "Note to Claude", act: () => showNote(element, block) });
  if (!block.stays) all.push({ icon: ICONS.trash, name: "Delete", act: () => remove(element), bad: true });
  return choiceGrid(all);
}
function showNote(element: HTMLElement, block: Block) {
  form("Note to Claude", [{ name: "note", label: "What should Claude do here?", type: "words", hint: "Only Claude sees it. Empty it to take it back." }], { note: block.note ?? "" }, async ({ note }) => {
    const id = element.dataset.edit!;
    await post("/_edit/note", { file: fileOf(id), id: id.slice(fileOf(id).length + 1), note });
    await load();
    say(String(note).trim() ? "Claude will see it" : "Note taken back");
  });
}

const PLACES = [
  { title: "Unit Journal", value: "journal" },
  { title: "Code.org", value: "code" },
  { title: "Game", value: "game" },
];
const MINUTES: Field = { name: "minutes", label: "Minutes", type: "number" };
// The fields each part's form has. The same ones make a new part and change one.
function fieldsFor(name: string, fresh: boolean): Field[] {
  const options = (all: { title: string; url: string }[] = []) => all.map(({ title }) => ({ title, value: title }));
  switch (name) {
    case "question":
      return [{ name: "question", label: "Question", type: "line", hint: "One most students would have by now." }, { name: "answer", label: "Answer", type: "words", hint: "A sentence and an example. You can add more after." }];
    case "image":
      return [{ name: "file", label: "Picture", type: "picture", hint: "It'll be public, so no students' faces, names or work." }, { name: "alt", label: "What it shows", type: "words", hint: "For students who can't see it." }];
    case "code":
      return [{ name: "language", label: "Language", type: "pick", options: [{ title: "JavaScript", value: "js" }, { title: "Plain text", value: "text" }, { title: "HTML", value: "html" }, { title: "CSS", value: "css" }] }, { name: "code", label: "Code", type: "code" }];
    case "term":
      return [{ name: "word", label: "Glossary word", type: "search", options: options(choices?.words), hint: "For a word that isn't here, leave Claude a note." }];
    case "video":
      return [{ name: "video", label: "Video", type: "search", options: choices?.videos ?? [], hint: "These are already on the site. For a new one, leave Claude a note." }, { name: "title", label: "Title", type: "line" }];
    case "step":
      return [{ name: "title", label: "Title", type: "line", hint: "Start with a verb." }, { name: "place", label: "Where", type: "pick", options: PLACES }, MINUTES, ...(fresh ? [{ name: "text", label: "What to do", type: "words" } as Field] : [])];
    case "terms":
      return [{ name: "words", label: "Words to draw", type: "many", options: options(choices?.words) }];
    case "question-of-the-day":
      return [{ name: "question", label: "Question of the Day", type: "words" }, { name: "hint", label: "Hint", type: "line", optional: true }];
    case "code-org":
      return [{ name: "levels", label: "Levels", type: "line", hint: "Like 3-5. Empty means all of them.", optional: true }, { ...MINUTES, optional: true }];
    case "game":
      return [{ name: "game", label: "Game", type: "search", options: choices?.games ?? [] }];
  }
  return [{ ...MINUTES, optional: true }];
}
const TITLES: Record<string, string> = { question: "Question", image: "Picture", code: "Code", term: "Vocabulary word", video: "Video", step: "Step", terms: "Vocabulary step", "question-of-the-day": "Question of the Day", "code-org": "Code.org levels", game: "Game", "new-unit-journal": "Start the Unit Journal", "code-org-account": "Code.org account" };

// Tapping a part opens its form, with everything to do with the whole of it below.
function showPart(element: HTMLElement, block: Block) {
  const actions = wholeGrid(element, block);
  if (!block.part) return void sheet(block.kind === "table" ? "Table" : "This block", actions);
  const { form: name, fields } = block.part;
  form(
    TITLES[name] ?? "This block",
    fieldsFor(name, false),
    fields,
    (values) => fromForm(() => act(element.dataset.edit!, { do: "fields", fields: values }), async (made) => {
      await refresh(element, "Saved");
      if (stale) element.dataset.edit = made.id;
    }),
    [make("h3", "", "Move, copy or delete"), actions],
    upload,
  );
}
// Runs a form's change in turn, and gives back what's wrong so the form can say it.
function fromForm(send: () => Promise<Made>, then: (made: Made) => Promise<void>) {
  return new Promise<string | void>((done) =>
    queue(async () => {
      try {
        const made = await send();
        changed(made.back);
        done();
        // The form closes first, so nothing is open when the page loads again.
        await new Promise((next) => setTimeout(next));
        await then(made);
      } catch (error) {
        say("");
        done(reason(error));
      }
    }),
  );
}

// The + menu: only what fits there. `beside` is where new words are typed.
function showAdd(beside: HTMLElement, id: () => string, adds: Adds[], where: Where = "") {
  if (!commit(true)) return;
  const spot = beside.closest<HTMLElement>(".tap-to-edit-add") ?? beside;
  const fill = (name: string, values: Values = {}) => () =>
    form(TITLES[name], fieldsFor(name, true), values, (typed) => {
      if (name === "video" && typed.video && !typed.title) typed.title = choices?.videos.find(({ value }) => value === typed.video)?.title ?? "";
      return fromForm(() => act(id(), { do: "add", form: name, fields: typed, where }), async (made) => ((stale = true), await refresh(null, "Added", made.id)));
    }, [], upload);
  const straight = (name: string) => () => change(id, { do: "add", form: name, fields: {}, where }, "Added");
  const type = (kind: "paragraph" | "list" | "heading", ordered = false) => () => draft(kind, spot, id, adds, undefined, ordered, where);
  const all: Partial<Record<Adds, Choice[]>> = {
    paragraph: [{ icon: ICONS.text, name: "Text", act: type("paragraph") }],
    heading: [{ icon: ICONS.heading, name: "Heading", act: type("heading") }],
    list: [{ icon: ICONS.list, name: "List", act: type("list") }, { icon: ICONS.numbers, name: "Numbered list", act: type("list", true) }],
    question: [{ icon: ICONS.question, name: "Question and answer", act: fill("question") }],
    image: [{ icon: ICONS.image, name: "Picture", act: fill("image") }],
    table: [{ icon: ICONS.table, name: "Table", act: straight("table") }],
    code: [{ icon: ICONS.code, name: "Code", act: fill("code", { language: "js" }) }],
    video: choices?.videos.length ? [{ icon: ICONS.video, name: "Video", act: fill("video") }] : [],
    term: choices?.words.length ? [{ icon: ICONS.word, name: "Vocabulary word", act: fill("term") }] : [],
    step: [
      { icon: ICONS.journal, name: "Journal step", act: fill("step", { place: "journal", minutes: "5" }) },
      { icon: ICONS.code, name: "Code.org levels", act: fill("code-org") },
      { icon: ICONS.game, name: "Game", act: fill("game") },
      { icon: ICONS.word, name: "Vocabulary", act: fill("terms") },
      { icon: ICONS.question, name: "Question of the Day", act: fill("question-of-the-day") },
      { icon: ICONS.journal, name: "Start the Unit Journal", act: straight("new-unit-journal") },
    ],
  };
  const copied = clipboard();
  const fits = copied && (adds.includes(copied.kind as Adds) || (copied.kind === "question" && adds.includes("heading")) || (copied.kind === "figure" && adds.includes("image")));
  const parts = [choiceGrid(adds.flatMap((each) => all[each] ?? []))];
  if (fits) parts.unshift(choiceGrid([{ icon: ICONS.paste, name: `Paste “${copied.about}”`, act: () => change(id, { do: "add", copied: copied.copied, where }, "Pasted") }]));
  sheet(adds.includes("step") ? "Add a step" : "Add", ...parts);
}

// Makes a phone's photo small enough for a page, and leaves out where and when it was taken.
async function upload(file: File, name: string): Promise<string> {
  if (!name.trim()) throw new Refused("Say what the picture shows.");
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Refused("This phone can't open that picture. Try a screenshot of it.");
  const scale = Math.min(1, 1600 / Math.max(picture.width, picture.height));
  const canvas = make("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const data = canvas.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.85).split(",")[1];
  return (await post<{ file: string }>("/_edit/picture", { name, data })).file;
}

function changed(back: string) {
  past.undo.push(back);
  past.redo = [];
  remember();
}

// One save at a time, in order.
function queue(work: () => Promise<void>) {
  waiting++;
  say(SAVING);
  saving = saving.then(work).finally(() => waiting--);
}

class Refused extends Error {
  gone = false;
}
const reason = (error: unknown) => (error instanceof Refused ? error.message : "Can't reach the Mac. Is it awake?");

// Every change gives back what would undo it, and the name of the block it's in.
interface Made {
  id: string;
  back: string;
  gone: boolean;
  whole: boolean;
}
async function post<Answer>(path: string, body: object): Promise<Answer> {
  const answer = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, page: location.pathname }) });
  const said = (await answer.json()) as Answer & { error?: string };
  if (answer.ok) return said;
  const refused = new Refused(said.error);
  refused.gone = answer.status === 409;
  throw refused;
}
// Changes one block: its words, its fields, or all of it.
function act(id: string, what: object) {
  const file = fileOf(id);
  return post<Made>("/_edit/act", { ...what, file, id: id.slice(file.length + 1) });
}

// Undoes the last change on this page, or redoes the last undo.
function step(way: Way) {
  if (editing || !past[way].length) return;
  queue(async () => {
    const back = past[way].at(-1);
    if (!back) return say("");
    try {
      const made = await post<Made>("/_edit/act", { do: "undo", back });
      past[way].pop();
      past[way === "undo" ? "redo" : "undo"].push(made.back);
      remember();
      const element = placed(made.id);
      if (made.whole || !element) stale = true;
      await refresh(element ?? null, way === "undo" ? "Undone" : "Redone", made.gone ? "" : made.id);
    } catch (error) {
      // Those words were changed somewhere else since, so this one can't be undone. The one before it still can.
      if (error instanceof Refused && error.gone) past[way].pop();
      remember();
      say(error instanceof Refused && error.gone ? `Those words changed since, so there's nothing to ${way}` : reason(error), true);
    }
  });
}

// Shows the page's new version of one block, and learns every block's new name. When a block came or went it loads the
// page again, once nothing is open or still saving. `spot` is a block to bring into view.
async function refresh(element: HTMLElement | null, done: string, spot = "") {
  const fresh = new DOMParser().parseFromString(await (await fetch(location.href, { cache: "no-store" })).text(), "text/html");
  const mine = marked(document);
  const theirs = marked(fresh);
  if (mine.length !== theirs.length) stale = true;
  if (stale) {
    if (!editing && waiting === 1 && !document.querySelector("dialog[open]")) reload(done, spot);
    else say(waiting > 1 ? SAVING : done);
    return;
  }
  // Words opened again while they were saving are left alone.
  const open = editing?.element === element;
  const goal = element?.matches("p.goal") && fresh.querySelector("p.goal");
  if (goal && !open) element!.innerHTML = goal.innerHTML;
  // A cell shows again with its whole table.
  const target = element?.closest("table") ?? element;
  mine.forEach(({ comment, element: shown }, i) => {
    if (shown && shown === target && !open && !target.contains(editing?.element ?? null)) target.innerHTML = theirs[i].element?.innerHTML ?? target.innerHTML;
    comment.nodeValue = theirs[i].comment.nodeValue;
  });
  await load();
  if (spot) reveal(spot);
  say(waiting > 1 ? SAVING : done);
}

// The element in a block's place, whatever its words are now.
const placeOf = (id: string) => id.slice(0, id.lastIndexOf(":"));
const placed = (id: string) => [...document.querySelectorAll<HTMLElement>("[data-edit]")].find((each) => placeOf(each.dataset.edit!) === placeOf(id));
// Brings a block into view, even inside a closed answer.
function reveal(id: string) {
  const element = placed(id);
  for (let at = element?.closest("details"); at; at = at.parentElement!.closest("details")) at.open = true;
  element?.scrollIntoView({ block: "nearest", behavior: "instant" });
}

// Loads the page again in the same place, with the same answers open.
const AFTER = "tap-to-edit-after";
const answers = () => [...document.querySelectorAll("details")];
function reload(done: string, spot = "") {
  leaving = true;
  // Or the browser would scroll back to its own idea of the place, after `resume` has.
  window.history.scrollRestoration = "manual";
  const open = answers().map((each) => (each.open ? each.textContent : null));
  sessionStorage.setItem(AFTER, JSON.stringify({ done, spot, open, y: scrollY }));
  location.reload();
}
function resume() {
  const kept = sessionStorage.getItem(AFTER);
  sessionStorage.removeItem(AFTER);
  window.history.scrollRestoration = "auto";
  if (!kept) return;
  const { done, spot, open, y } = JSON.parse(kept) as { done: string; spot: string; open: (string | null)[]; y: number };
  // By place when they're all still here, or else by their words.
  answers().forEach((each, i, all) => (each.open = all.length === open.length ? open[i] !== null : open.includes(each.textContent)));
  const settleIn = () => {
    scrollTo({ top: y, behavior: "instant" });
    if (spot) reveal(spot);
  };
  settleIn();
  // The browser can move the page once more when it finishes loading.
  if (document.readyState !== "complete") addEventListener("load", () => requestAnimationFrame(() => !editing && settleIn()), { once: true });
  say(done);
}

// Never loses what was typed: it stays on screen to copy.
function failed(why: string, text: string) {
  const box = make("dialog", "tap-to-edit-failed");
  const title = document.createElement("h2");
  title.textContent = "Not saved";
  const reason = document.createElement("p");
  reason.textContent = why;
  const words = document.createElement("textarea");
  words.value = text;
  words.readOnly = true;
  words.setAttribute("aria-label", "What you typed");
  box.append(title, reason, words, button("Close", "Close this message", () => box.remove()));
  document.body.append(box);
  box.showModal();
  say("");
  show();
}

document.addEventListener(
  "click",
  (event) => {
    if (!on || !(event.target instanceof Element) || event.target.closest("#tap-to-edit, .tap-to-edit-add, dialog")) return;
    if (editing?.element.contains(event.target)) return event.preventDefault();
    const element = event.target.closest<HTMLElement>("[data-edit]");
    if (!commit(!!element)) return event.preventDefault();
    if (!element) {
      if (event.target.closest(".post-content :is(table, pre, img, blockquote, figure)")) say("This can't be changed here yet. Leave Claude a note beside it.", true);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const { clientX: x, clientY: y } = event;
    if (blocks.has(element.dataset.edit!)) tapped(element, x, y);
    // The page has only just loaded.
    else void loading.then(() => element.isConnected && tapped(element, x, y));
  },
  true,
);
function tapped(element: HTMLElement, x: number, y: number) {
  const block = blocks.get(element.dataset.edit!);
  if (block && !["paragraph", "heading", "list", "summary", "cell"].includes(block.kind)) showPart(element, block);
  else start(element, x, y);
}
addEventListener("beforeunload", (event) => {
  if (!leaving && (editing || waiting)) event.preventDefault();
});
addEventListener("keydown", (event) => {
  if (!on || editing || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
  if (event.target instanceof Element && event.target.closest("input, textarea, dialog")) return;
  event.preventDefault();
  step(event.shiftKey ? "redo" : "undo");
});

// A phone's keyboard covers the bottom of the page, so the controls sit just above it.
const float = () => {
  const seen = window.visualViewport!;
  const style = document.documentElement.style;
  style.setProperty("--tap-to-edit-lift", `${Math.min(0, seen.offsetTop + seen.height - document.documentElement.clientHeight)}px`);
  style.setProperty("--tap-to-edit-seen", `${seen.height}px`);
};
window.visualViewport?.addEventListener("resize", float);
window.visualViewport?.addEventListener("scroll", float);

document.body.append(root);
setOn(sessionStorage.getItem("tap-to-edit") === "on");
const loading = load();
void loading.then(resume);
