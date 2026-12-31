// The editor's look: its icons, buttons, and the sheet that slides up with choices or a form.
const svg = (path: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
export const ICONS = {
  pencil: svg('<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5 4 20z"/><path d="M14.5 6l3.5 3.5"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  redo: svg('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>'),
  bold: svg('<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>'),
  italic: svg('<path d="M10 5h7M7 19h7M14 5l-4 14"/>'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>'),
  open: svg('<path d="M14 5h5v5M19 5l-8 8"/><path d="M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/>'),
  trash: svg('<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>'),
  unlink: svg('<path d="M13 18l-1 1a4 4 0 0 1-6-5.5l2-2"/><path d="M11 6l1-1a4 4 0 0 1 6 5.5l-2 2"/><path d="M4 4l16 16"/>'),
  more: svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  up: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  down: svg('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>'),
  cut: svg('<circle cx="6" cy="6.5" r="2.5"/><circle cx="6" cy="17.5" r="2.5"/><path d="M8.2 8L20 18M8.2 16L20 6"/>'),
  paste: svg('<rect x="6" y="5" width="12" height="16" rx="2"/><path d="M9 5V3h6v2M9.5 14h5M12 11.5v5"/>'),
  note: svg('<path d="M4 5h16v11H10l-4 4v-4H4z"/>'),
  text: svg('<path d="M5 6h14M12 6v13"/>'),
  list: svg('<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>'),
  numbers: svg('<path d="M10 6h10M10 12h10M10 18h10M4 4.5l1.5-.5v4M4 15.5c0-1.5 2.5-1.5 2.5 0 0 1-2.5 2-2.5 3h2.5"/>'),
  heading: svg('<path d="M6 5v14M18 5v14M6 12h12"/>'),
  question: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .8-1 1.7M12 16.5h.01"/>'),
  image: svg('<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 16l4.5-4.5 4 4 2.5-2.5 5 4.5M15 9h.01"/>'),
  table: svg('<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M4 10h16M4 14.5h16M11 5v14"/>'),
  code: svg('<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>'),
  video: svg('<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M10.5 9.5l4 2.5-4 2.5z"/>'),
  word: svg('<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11"/>'),
  journal: svg('<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 4v16M12.5 9h3M12.5 13h3"/>'),
  game: svg('<rect x="3" y="7" width="18" height="11" rx="5"/><path d="M8 10.5v4M6 12.5h4M15 11.5h.01M17.5 13.5h.01"/>'),
};

export function make<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className = "", text = ""): HTMLElementTagNameMap[Tag] {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text) made.textContent = text;
  return made;
}
export function row(className: string, ...children: HTMLElement[]) {
  const made = make("div", className);
  made.append(...children);
  return made;
}
export function button(picture: string, name: string, act: () => void) {
  const made = make("button");
  made.type = "button";
  made.innerHTML = picture;
  made.setAttribute("aria-label", name);
  made.title = name;
  // Keep the words selected, and the phone's keyboard open.
  made.addEventListener("pointerdown", (event) => event.preventDefault());
  made.addEventListener("click", act);
  return made;
}

export interface Choice {
  icon: string;
  name: string;
  act: () => void;
  // Greyed out, still in its place.
  off?: boolean;
  bad?: boolean;
}
// A sheet from the bottom of the screen. Tapping outside it or Escape closes it.
export function sheet(title: string, ...parts: HTMLElement[]) {
  document.querySelector<HTMLDialogElement>(".tap-to-edit-sheet")?.remove();
  const box = make("dialog", "tap-to-edit-sheet");
  const heading = make("h2", "", title);
  heading.id = "tap-to-edit-sheet-title";
  box.setAttribute("aria-labelledby", heading.id);
  const shut = button(ICONS.close, "Close", () => box.close());
  box.append(row("top", heading, shut), ...parts);
  box.addEventListener("close", () => box.remove());
  box.addEventListener("click", (event) => event.target === box && box.close());
  heading.tabIndex = -1;
  heading.autofocus = true;
  document.body.append(box);
  box.showModal();
  return box;
}
export function choiceGrid(choices: Choice[]) {
  const grid = make("div", "choices");
  for (const { icon, name, act, off, bad } of choices) {
    const made = make("button", bad ? "bad" : "");
    made.type = "button";
    made.innerHTML = icon;
    made.append(make("span", "", name));
    made.disabled = !!off;
    made.addEventListener("click", () => {
      made.closest("dialog")!.close();
      act();
    });
    grid.append(made);
  }
  return grid;
}

export interface Option {
  title: string;
  value: string;
}
export interface Field {
  name: string;
  label: string;
  type: "line" | "words" | "code" | "number" | "pick" | "search" | "many" | "picture";
  hint?: string;
  options?: Option[];
  optional?: boolean;
}
export type Values = Record<string, string | string[]>;

// A form in a sheet. `done` gets what was typed, and gives back what's wrong with it, or nothing.
export function form(title: string, fields: Field[], values: Values, done: (values: Values) => Promise<string | void>, after: HTMLElement[] = [], upload?: (file: File, name: string) => Promise<string>) {
  const got: Values = { ...values };
  const body = make("form");
  body.noValidate = true;
  const wrong = make("p", "wrong");
  wrong.setAttribute("role", "alert");
  const ready: (() => Promise<void>)[] = [];
  for (const field of fields) {
    const id = `tap-to-edit-field-${field.name}`;
    const label = make("label", "", field.label);
    label.htmlFor = id;
    if (field.optional) label.append(make("small", "", " optional"));
    const holder = row("field", label);
    if (field.hint) holder.append(make("small", "", field.hint));
    const now = String(got[field.name] ?? "");
    if (field.type === "pick") {
      const picks = make("div", "picks");
      picks.setAttribute("role", "radiogroup");
      picks.setAttribute("aria-label", field.label);
      for (const { title, value } of field.options!) {
        const pick = make("label", "pick", title);
        const input = make("input");
        Object.assign(input, { type: "radio", name: id, value, checked: value === now });
        input.addEventListener("change", () => (got[field.name] = value));
        pick.prepend(input);
        picks.append(pick);
      }
      label.htmlFor = "";
      holder.append(picks);
    } else if (field.type === "search" || field.type === "many") holder.append(search(id, field, got));
    else if (field.type === "picture") {
      const input = make("input");
      Object.assign(input, { type: "file", id, accept: "image/*" });
      const shown = make("img");
      shown.alt = "";
      shown.hidden = !now;
      if (now) shown.src = now;
      let file: File | undefined;
      input.addEventListener("change", () => {
        file = input.files?.[0];
        if (!file) return;
        shown.src = URL.createObjectURL(file);
        shown.hidden = false;
      });
      ready.push(async () => {
        if (file) got[field.name] = await upload!(file, String(got.alt ?? ""));
      });
      holder.append(shown, input);
    } else {
      const input = field.type === "words" || field.type === "code" ? make("textarea", field.type) : make("input");
      input.id = id;
      input.value = now;
      if (input instanceof HTMLInputElement) {
        input.type = "text";
        if (field.type === "number") input.inputMode = "numeric";
      } else input.rows = field.type === "code" ? 8 : 4;
      if (field.type === "code") Object.assign(input, { autocapitalize: "off", spellcheck: false });
      input.addEventListener("input", () => (got[field.name] = input.value));
      holder.append(input);
    }
    body.append(holder);
  }
  const send = make("button", "send", "Save");
  send.type = "submit";
  body.append(wrong, send);
  body.addEventListener("input", () => (wrong.textContent = ""));
  body.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    send.disabled = true;
    send.textContent = "Saving…";
    wrong.textContent = "";
    try {
      for (const step of ready) await step();
      const problem = await done(got);
      if (!problem) return box.close();
      wrong.textContent = problem;
    } catch (error) {
      wrong.textContent = (error as Error).message;
    }
    send.disabled = false;
    send.textContent = "Save";
    wrong.scrollIntoView({ block: "nearest" });
  });
  const box = sheet(title, body, ...after);
  return box;
}

// Type to find one, or many. What's chosen shows as chips that a tap takes away.
function search(id: string, field: Field, got: Values) {
  const many = field.type === "many";
  const input = make("input");
  Object.assign(input, { type: "text", id, autocomplete: "off", placeholder: "Type to search" });
  const chips = make("div", "chips");
  const found = make("div", "found");
  const chosen = () => [got[field.name] ?? []].flat().filter(Boolean);
  const titleOf = (value: string) => field.options!.find((each) => each.value === value)?.title ?? value;
  function draw() {
    chips.replaceChildren(
      ...chosen().map((value) => {
        const chip = make("button", "chip", titleOf(value));
        chip.type = "button";
        chip.setAttribute("aria-label", `Take out ${titleOf(value)}`);
        chip.addEventListener("click", () => {
          got[field.name] = many ? chosen().filter((each) => each !== value) : "";
          draw();
        });
        return chip;
      }),
    );
    found.replaceChildren(
      ...matching(field.options!, input.value, 30).filter(({ value }) => !chosen().includes(value)).slice(0, input.value ? 8 : 5).map(({ title, value }) => {
        const each = make("button", "", title);
        each.type = "button";
        each.addEventListener("click", () => {
          got[field.name] = many ? [...chosen(), value] : value;
          input.value = "";
          draw();
        });
        return each;
      }),
    );
    found.hidden = !many && !!chosen().length && !input.value;
  }
  input.addEventListener("input", draw);
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (input.value) found.querySelector("button")?.click();
  });
  draw();
  return row("search", chips, input, found);
}
// Titles that start with what's typed come first.
export function matching<T extends { title: string }>(all: T[], typed: string, most: number): T[] {
  const text = typed.trim().toLowerCase();
  const starts = all.filter(({ title }) => title.toLowerCase().startsWith(text));
  return [...starts, ...all.filter((each) => !starts.includes(each) && each.title.toLowerCase().includes(text))].slice(0, most);
}
