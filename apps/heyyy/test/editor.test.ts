import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { added, type Block, change, find, mark, moved, opposite, place, readSummary, removal, scan, writeSummary } from "../editor/blocks.ts";
import { type Fields, No, read, write } from "../editor/parts.ts";
import { reshape } from "../editor/tables.ts";
import { open, refusal, tidy, toMarkdown } from "../editor/words.ts";

const PAGE = `---
title: Bread
summary: Bake a loaf.
---

## Goal
{{< goal >}}

### Who bakes?
{{< collapse >}}

Lots of people:

- **Ana** bakes _rye_.
- Ben bakes [buns](/buns/).
    - and rolls

{{</ collapse >}}

{{< step place="journal" title="Try it" >}}
Knead it.
Then wait.

| Flour | Water |
|-------|-------|
| 2     | 1     |

![A loaf](/loaf.jpg)
{{< /step >}}

\`\`\`js
- not a list
\`\`\`

<!-- ## Hidden

Hidden words. -->

1. Bake
2. Eat
`;
const named = (text: string) => scan(PAGE).find((block) => block.text === text)!;
const apply = (source: string, one: ReturnType<typeof change>) => {
  const at = place(source, one);
  return at === -1 ? null : source.slice(0, at) + one.to + source.slice(at + one.from.length);
};
const put = (block: Block, text: string) => change("bread.md", PAGE, block.start, block.end, text);
const WORDS = ["paragraph", "heading", "list", "summary", "cell"];
const words = (source: string) => scan(source).filter(({ kind }) => WORDS.includes(kind) && kind !== "cell").map(({ kind, text }) => [kind, text]);

test("finds the words on a page, and leaves shortcodes, tables, code, pictures and hidden words alone", () => {
  assert.deepEqual(words(PAGE), [
    ["heading", "Goal"],
    ["heading", "Who bakes?"],
    ["paragraph", "Lots of people:"],
    ["list", "- **Ana** bakes _rye_.\n- Ben bakes [buns](/buns/).\n    - and rolls"],
    ["paragraph", "Knead it.\nThen wait."],
    ["list", "1. Bake\n2. Eat"],
    ["summary", "Bake a loaf."],
  ]);
});

test("marking a page only adds comments, and never inside a hidden one", () => {
  const marked = mark(PAGE, "bread.md");
  assert.equal(marked.replace(/<!--edit.*-->\n/g, ""), PAGE);
  assert.doesNotMatch(marked.slice(marked.indexOf("<!-- ## Hidden"), marked.indexOf("Hidden words. -->")), /<!--edit/);
  assert.equal(mark("---\ntitle: Empty\n---\n", "empty.md"), "---\ntitle: Empty\n---\n", "a page with no words stays empty");
});

test("saving changes one block and nothing else", () => {
  assert.equal(apply(PAGE, put(named("Lots of people:"), "Many people:")), PAGE.replace("Lots of people:", "Many people:"));
  assert.equal(apply(PAGE, put(named("Bake a loaf."), writeSummary("Bake: a loaf"))), PAGE.replace("Bake a loaf.", '"Bake: a loaf"'));
});

test("saving finds words that moved, but never overwrites ones that changed", () => {
  const block = named("Lots of people:");
  const moved = PAGE.replace("### Who bakes?", "New words first.\n\n### Who bakes?");
  assert.equal(find(moved, block.id)!.text, "Lots of people:");
  assert.equal(find(PAGE.replace("Lots of people:", "A few people:"), block.id), undefined);
});

const without = (text: string) => {
  const range = removal(PAGE, named(text))!;
  return change("bread.md", PAGE, range.start, range.end, "");
};
test("deleting takes out one block, and a question's answer with it", () => {
  assert.equal(apply(PAGE, without("Lots of people:")), PAGE.replace("Lots of people:\n\n", ""));
  assert.equal(apply(PAGE, without("Knead it.\nThen wait.")), PAGE.replace("Knead it.\nThen wait.\n", ""));
  assert.equal(apply(PAGE, without("1. Bake\n2. Eat")), PAGE.replace("\n1. Bake\n2. Eat\n", ""));
  const question = "### Who bakes?\n{{< collapse >}}\nWe do.\n{{</ collapse >}}\n\n";
  const page = `## Lesson\n\n${question}### Why?\n\nWhy not.\n\n## Next\n\n{{< step >}}\n### Inside\nWords.\n{{< /step >}}\n`;
  const cut = (text: string) => {
    const { start, end } = removal(page, scan(page).find((block) => block.text === text)!)!;
    return page.slice(0, start) + page.slice(end);
  };
  assert.equal(cut("Who bakes?"), page.replace(question, ""));
  assert.equal(cut("Why?"), page.replace("### Why?\n\nWhy not.\n\n", ""));
  assert.equal(cut("Inside"), page.replace("### Inside\nWords.\n", ""), "never past the end of the step it's in");
  for (const text of ["Goal", "Bake a loaf."]) assert.equal(removal(PAGE, named(text)), null, `${text} stays`);
});

test("undoing puts every block back exactly, even when the page changed somewhere else", () => {
  for (const block of scan(PAGE).filter((block) => removal(PAGE, block))) {
    const one = without(block.text);
    assert.equal(apply(apply(PAGE, one)!, opposite(one)), PAGE, block.text);
  }
  const one = without("1. Bake\n2. Eat");
  const other = apply(PAGE, one)!.replace("Lots of people:", "Many people:");
  assert.equal(apply(other, opposite(one)), PAGE.replace("Lots of people:", "Many people:"));
  assert.equal(apply(PAGE.replace("Lots of", "A few"), opposite(put(named("Lots of people:"), "Many people:"))), null);
});

test("a summary survives YAML's special characters", () => {
  for (const text of ["Bake a loaf.", "Bake: a loaf", 'Say "hi" #1', "true", "It's 5% done"]) assert.equal(readSummary(writeSummary(text)), text);
});

test("a block opens only when it comes back exactly as it was", () => {
  for (const { kind, text } of scan(PAGE).filter(({ kind }) => WORDS.includes(kind))) {
    const opened = open(kind, text);
    assert.ok(opened, text);
    assert.equal(toMarkdown(kind, opened.node, opened.indent), text);
  }
  for (const text of ["See {{< relref \"x\" >}}", "A <br> tag", "A ![picture](/a.jpg)"]) assert.equal(open("paragraph", text), null, text);
});

test("spaces typed at the ends of a line don't stop it saving", () => {
  const { node } = open("paragraph", "Go **now**")!;
  const typed = node.copy(node.content.addToStart(node.type.schema.text("  ")).addToEnd(node.type.schema.text(" ")));
  assert.equal(toMarkdown("paragraph", typed, 2), null);
  assert.equal(toMarkdown("paragraph", tidy(typed), 2), "Go **now**");
  assert.equal(tidy(open("list", "- a\n- b")!.node).childCount, 2);
});

test("refuses words that would break the page or a lesson's rules", () => {
  assert.equal(refusal("paragraph", "Fine words, ~5 mins."), null);
  assert.match(refusal("paragraph", "  ")!, /empty/);
  assert.match(refusal("paragraph", "[Watch](https://youtu.be/abc)")!, /YouTube/);
  assert.match(refusal("paragraph", "[Go](javascript:alert(1))")!, /web address/);
  assert.match(refusal("paragraph", "{{< goal >}}")!, /can't write/);
  assert.match(refusal("paragraph", "<script>alert(1)</script>")!, /can't write/);
  assert.match(refusal("heading", "One\nTwo")!, /one line/);
});

test("nearly all of mrlevine.com's words can be edited", () => {
  const content = new URL("../../../sites/mrlevine/content/", import.meta.url).pathname;
  const files = (readdirSync(content, { recursive: true }) as string[]).filter((file) => file.endsWith(".md"));
  const blocks = files.flatMap((file) => scan(readFileSync(content + file, "utf8"))).filter(({ kind }) => WORDS.includes(kind));
  const editable = blocks.filter(({ kind, text }) => open(kind, kind === "summary" ? readSummary(text) : text));
  assert.ok(editable.length / blocks.length > 0.95, `${editable.length} of ${blocks.length}`);
});

const LESSON = `---
summary: Bake.
---

## Goal
{{< goal >}}

## Lesson
### One?
{{< collapse >}}

First.

- a list

{{% define "Bread" %}}

{{</ collapse >}}

### Two?

| A | B |
|---|--:|
| 1 | x |
| 2 |   |

{{< collapse >}}
{{</ collapse >}}

## Assignment
{{< path >}}
{{< terms "Bread" />}}
{{< step place="journal" time="~5 mins" title="Draw it" >}}
Draw a loaf.
{{< /step >}}
{{< question-of-the-day question="Why?" hint="Look up" >}}
{{< /path >}}
`;
const at = (text: string, source = LESSON) => scan(source).find((block) => block.text === text || block.text.startsWith(text))!;
const edit = ({ start, end, to }: { start: number; end: number; to: string }, source = LESSON) => source.slice(0, start) + to + source.slice(end);

test("finds a lesson's parts, and what can be added after each", () => {
  const kinds = (kind: string) => scan(LESSON).filter((block) => block.kind === kind).length;
  assert.deepEqual(["table", "cell", "step", "term", "empty"].map(kinds), [1, 6, 3, 1, 1]);
  assert.deepEqual(at("One?").adds, ["question"]);
  assert.deepEqual(at("| A").adds, ["image", "table", "code", "video"], "only something to look at goes above an answer");
  assert.ok(at("First.").adds.includes("term"));
  assert.deepEqual(at("{{< terms").adds, ["step"]);
  assert.deepEqual([at("Goal").adds, at("Assignment").adds], [[], []]);
});

test("moves a question with its answer, a step, or words inside an answer", () => {
  const go = (text: string, by: 1 | -1) => {
    const range = moved(LESSON, scan(LESSON), at(text), by);
    return range && edit(range);
  };
  const down = go("One?", 1)!;
  assert.ok(down.indexOf("### Two?") < down.indexOf("### One?") && down.indexOf("| A") < down.indexOf("### One?") && down.indexOf("## Assignment") > down.indexOf("First."));
  assert.equal(go("Two?", -1), down);
  assert.equal(go("- a list", -1), LESSON.replace("First.\n\n- a list", "- a list\n\nFirst."));
  assert.equal(go("{{< terms", 1), LESSON.replace(/(\{\{< terms.*\n)([^]*?\/step >\}\}\n)/, "$2$1"));
  for (const [text, by] of [["One?", -1], ["Two?", 1], ["First.", -1], ["Goal", 1]] as const) assert.equal(go(text, by), null, text);
});

test("adds after a block, with the blank lines it needs", () => {
  assert.equal(edit(added(LESSON, at("First."), "Next.")), LESSON.replace("First.\n", "First.\n\nNext.\n"));
  assert.equal(edit(added(LESSON, at("Draw a loaf."), "Eat it.")), LESSON.replace("loaf.\n", "loaf.\n\nEat it.\n"));
  const question = write("question", { question: "Why?", answer: "Because." });
  assert.equal(edit(added(LESSON, at("One?"), question)), LESSON.replace("### Two?", `${question}\n\n### Two?`));
  assert.equal(edit(added(LESSON, at("One?"), "![A](/a.svg)", "look")), LESSON.replace("### One?\n", "### One?\n\n![A](/a.svg)\n\n"));
  assert.equal(edit(added(LESSON, scan(LESSON).find(({ kind }) => kind === "empty")!, "Words.")), LESSON.replace("{{< collapse >}}\n{{</", "{{< collapse >}}\nWords.\n{{</"));
  assert.equal(edit(added(LESSON, at("{{< terms"), "{{< code-org />}}")), LESSON.replace('"Bread" />}}\n', '"Bread" />}}\n{{< code-org />}}\n'));
});

test("adds above the first thing in an assignment, a step or an answer", () => {
  assert.deepEqual(scan(LESSON).filter(({ first }) => first).map(({ text }) => text), ["First.", '{{< terms "Bread" />}}', "Draw a loaf."]);
  assert.equal(edit(added(LESSON, at("{{< terms"), "{{< code-org />}}", "before")), LESSON.replace("{{< path >}}\n", "{{< path >}}\n{{< code-org />}}\n"));
  assert.equal(edit(added(LESSON, at("First."), "Zero.", "before")), LESSON.replace("First.", "Zero.\n\nFirst."));
});

test("changes a table's rows, columns and cells", () => {
  const table = at("| A").text;
  const shape = (...args: [Parameters<typeof reshape>[1], number, number]) => { const done = reshape(table, ...args); return "text" in done ? done.text : null; };
  assert.equal(shape("row-add", 1, 0), "| A | B |\n|---|--:|\n| 1 | x |\n|  |  |\n| 2 |   |");
  assert.equal(shape("row-add", 0, 0), "| A | B |\n|---|--:|\n|  |  |\n| 1 | x |\n| 2 |   |");
  assert.equal(shape("row-down", 1, 0), "| A | B |\n|---|--:|\n| 2 |   |\n| 1 | x |");
  assert.equal(shape("column-delete", 0, 0), "| B |\n|--:|\n| x |\n|   |");
  assert.equal(shape("column-add", 0, 0), "| A | New | B |\n|---|---|--:|\n| 1 |  | x |\n| 2 |  |   |");
  assert.equal(shape("row-delete", 0, 0), null);
  assert.equal(toMarkdown("cell", open("cell", "a \\| b")!.node, 2), "a \\| b");
  const empty = scan(LESSON).filter(({ kind }) => kind === "cell").at(-1)!;
  assert.deepEqual([empty.text, empty.cell!.row, empty.cell!.column], ["", 2, 1]);
  assert.equal(edit({ start: empty.start, end: empty.end, to: "y" }).includes("| 2 | y  |"), true);
});

test("writes each part from its fields, and refuses what would break the page", () => {
  assert.equal(write("step", { title: "Say \"hi\"", place: "journal", minutes: "5", text: "Go." }), "{{< step place=\"journal\" time=\"~5 mins\" title=`Say \"hi\"` >}}\nGo.\n{{< /step >}}");
  assert.equal(write("step", { title: "New", place: "code", minutes: "7" }, at("{{< step").text), at("{{< step").text.replace('journal" time="~5 mins" title="Draw it', 'code" time="~7 mins" title="New'));
  assert.equal(write("code", { language: "js", code: "let a = 1;\n" }), "```js {linenos=table}\nlet a = 1;\n```");
  const bad: [string, Fields][] = [
    ["question", { question: "Why?", answer: "{{< goal >}}" }],
    ["question", { question: "", answer: "Yes." }],
    ["paragraph", { text: "<script>alert(1)</script>" }],
    ["paragraph", { text: "## Big" }],
    ["step", { title: 'x" >}}{{< y', place: "journal", minutes: "5", text: "Go." }],
    ["step", { title: "x", place: "moon", minutes: "5", text: "Go." }],
    ["step", { title: "x", place: "code", minutes: "lots", text: "Go." }],
    ["code", { code: "```\n<b>" }],
    ["image", { alt: "A loaf", file: "https://example.com/a.png" }],
    ["image", { alt: "", file: "/images/a.png" }],
    ["video", { video: "../x", title: "X" }],
    ["paragraph", { text: "[Watch](https://youtu.be/abc)" }],
    ["rawhtml", {}],
  ];
  for (const [form, fields] of bad) assert.throws(() => write(form, fields), { constructor: No }, form);
});

test("on every page of mrlevine.com, parts read back exactly, and every move undoes exactly", () => {
  const content = new URL("../../../sites/mrlevine/content/", import.meta.url).pathname;
  const files = (readdirSync(content, { recursive: true }) as string[]).filter((file) => file.endsWith(".md"));
  let parts = 0;
  let moves = 0;
  for (const file of files) {
    const source = readFileSync(content + file, "utf8");
    const blocks = scan(source);
    for (const block of blocks) {
      const now = WORDS.includes(block.kind) ? null : read(block.kind, block.text);
      if (now) {
        parts++;
        assert.equal(write(now.form, now.fields, block.text), block.text.replace('"question"=', "question="), file);
      }
      const range = moved(source, blocks, block, 1);
      if (!range) continue;
      moves++;
      const one = change(file, source, range.start, range.end, range.to);
      assert.equal(apply(apply(source, one)!, opposite(one)), source, `${file}: ${block.text.slice(0, 40)}`);
      const balance = (text: string) => scan(text).map(({ kind }) => kind).sort().join();
      if (block.kind === "step" || block.kind === "heading") assert.equal(balance(apply(source, one)!), balance(source), `${file}: ${block.text.slice(0, 40)}`);
    }
  }
  assert.ok(parts > 800 && moves > 1000, `${parts} parts, ${moves} moves`);
});
