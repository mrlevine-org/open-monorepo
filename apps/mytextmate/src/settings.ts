// The settings page (settings page slices, planned 2026-11-06): a student texts "settings" and gets a one-time link to
// a page with their settings and a preview of their next list, so they can set and forget them, as legacy's web app
// allowed. Served at app.mytextmate.com/settings/<token> (beta until legacy retired, 2026-11-12, and still for links made then). Pausing stays STOP
// (carriers require it), and events stay texting's job.
// Slice 1 showed the settings; slice 2 (2026-11-10) saves the schedule and list options, by the same rules as by text;
// slice 3 (2026-11-10) hides and shows Canvas classes, groups, kinds of items and single items, as "hide" and "show" do.

import { isBlocked } from "./core/blocked";
import { LINK_MS, newToken, SETTINGS_WORD, TOKEN_PATTERN } from "./core/connect";
import { DEFAULT_MAX_ITEMS, DEFAULT_SHOW_CLASS } from "./core/defaults";
import { buildDigest, type Digest, type Pull } from "./core/digest";
import { classLabel, eventLine, savedGreeting } from "./core/format";
import { HIDEABLE_TYPES, type Matched } from "./core/hiding";
import { GREETING_WORDS, NAME_WORDS, saveHiding, saveSettings, type Settings, shortWords } from "./core/preferences";
import { localDate, nextSendAt } from "./core/schedule";
import * as store from "./core/store";
import { formatForUser } from "./core/time";
import { settingsFeatures } from "./core/tips";
import { ICON_LINKS } from "./icons";

const BASE = "https://app.mytextmate.com";

// The app's screens since 2026-12-30 (#1349, Mr. Levine). The page below only answers links texted before that.
export function settingsUrl(token: string): string {
  return `${BASE}/open/${token}`;
}

// A new link to a user's settings page, for the page Canvas returns to (settings page slice 4). It works as long as a
// texted one.
export async function newSettingsLink(db: D1Database, userId: string, now = new Date()): Promise<string> {
  const token = newToken();
  await store.createLink(db, token, { userId, purpose: SETTINGS_WORD, expiresAt: new Date(now.getTime() + LINK_MS) });
  return settingsUrl(token);
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// US time zones by the names people use. A student whose saved zone isn't here also sees their own.
const ZONES: [string, string][] = [
  ["America/New_York", "Eastern Time"],
  ["America/Chicago", "Central Time"],
  ["America/Denver", "Mountain Time"],
  ["America/Phoenix", "Arizona (no daylight saving)"],
  ["America/Los_Angeles", "Pacific Time"],
  ["America/Anchorage", "Alaska Time"],
  ["Pacific/Honolulu", "Hawaii Time"],
];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_ITEMS = 20;
const MAX_DAYS_AHEAD = 30;

// What the form shows: the student's settings, or what they just sent when it needs fixing.
interface Form {
  sendTime: string;
  timeZone: string;
  days: number[]; // the days the list comes, 0 = Sunday
  greeting: string;
  name: string;
  maxItems: number; // 0 for no limit
  lookAheadDays: number;
  showClass: boolean;
}
type Errors = Partial<Record<keyof Form, string>>;
// A Canvas student's classes, groups and hidden single items, and what of them shows on their list (checked).
interface CanvasLists {
  courses: store.Course[];
  groups: store.Group[];
  items: store.StoredEvent[]; // single items they hid
}
interface Shown {
  classes: number[];
  groups: number[];
  types: string[];
  items: string[]; // hidden items checked to come back
}
// Each control's label, also naming it in the list of problems.
const LABELS: Record<keyof Form, string> = {
  sendTime: "Time",
  timeZone: "Time zone",
  days: "Days",
  greeting: "Greeting",
  name: "Name",
  maxItems: "Items a day",
  lookAheadDays: "Days ahead",
  showClass: "Show class names",
};

// The settings page for /settings/<token>, or null for any other address. The link works until it expires and can be
// opened again until then. Its first opening is kept as the link's usedAt, so /reflect can count who opened the page.
// `pull` brings back the items of a class, group or kind shown again, and takes a hidden group's away.
export async function settingsPage(request: Request, { db, now, pull }: { db: D1Database; now: Date; pull?: Pull }): Promise<Response | null> {
  const url = new URL(request.url);
  const token = url.pathname.match(/^\/settings\/([^/]+)$/)?.[1];
  if (token === undefined) return null;
  const link = TOKEN_PATTERN.test(token) ? await store.findLink(db, token, SETTINGS_WORD) : null;
  if (!link || Date.parse(link.expiresAt) <= now.getTime()) return page(EXPIRED, { status: 404 });
  const user = await store.findUser(db, link.userId);
  if (!user) return page(OPTED_OUT);
  const canvas = !!(await store.findConnection(db, user.id, "canvas"));
  const lists = canvas ? await canvasLists(db, user, now) : null;

  if (request.method === "POST") {
    // The token in the address is the login; a form posted from another site is refused as well.
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return page(`<h1>That didn't save</h1><p>Open the link from your text again.</p>`, { status: 403 });
    const data = await request.formData();
    const { form, errors } = readForm(data, user, canvas);
    const shown = lists && readShown(data, lists);
    // The page's own script autosaves each field (Mr. Levine, 2026-11-10) and gets the problems and the new preview
    // back. A field with a problem keeps its saved value, and the others still save. Without the script, the Save
    // button sends the whole form, and a problem saves nothing.
    const autosave = request.headers.get("Accept") === "application/json";
    if (!autosave && Object.keys(errors).length) return page(await settingsBody(db, user, now, lists, form, shown, errors), { status: 400, title: "Fix the settings marked below" });
    const saved = await saveForm(db, user, now, { form, errors, lists, shown, channel: "web", pull });
    if (autosave) {
      const problems = Object.fromEntries(Object.entries(errors).map(([field, message]) => [field, `${LABELS[field as keyof Form]}: ${message}`]));
      return Response.json({ saved, errors: problems, preview: await previewSection(db, user, now) }, { headers: { "Cache-Control": "no-store" } });
    }
    // Back to the page, so reloading it never sends the form again.
    return new Response(null,{ status: 303, headers: { Location: `${url.pathname}?saved=1`, "Cache-Control": "no-store" } });
  }

  if (!link.usedAt) await store.useLink(db, token, now);
  const saved = url.searchParams.has("saved");
  return page(await settingsBody(db, user, now, lists, formOf(user), lists && shownOf(user, lists), {}, saved), saved ? { title: "Saved" } : {});
}

// Saves every field without a problem, and what was hidden or shown. Returns what changed.
async function saveForm(
  db: D1Database,
  user: store.User,
  now: Date,
  { form, errors, lists, shown, channel, pull }: { form: Form; errors: Errors; lists: CanvasLists | null; shown: Shown | null; channel: "web" | "app"; pull?: Pull },
): Promise<string[]> {
  const kept = formOf(user);
  for (const field of Object.keys(errors) as (keyof Form)[]) Object.assign(form, { [field]: kept[field] });
  const changes = changed(form, user, !!lists);
  if (Object.keys(changes).length) await saveSettings(db, user, changes, now);
  const hiding = lists && shown ? await saveShown(db, user, lists, shown) : null;
  if (hiding?.pull && pull) await pull(db, user.id, now).catch((error) => console.error(`Pull after settings for ${user.id} failed: ${error instanceof Error ? error.message : String(error)}`));
  if (!Object.keys(changes).length && !hiding) return [];
  const features = [...settingsFeatures({ ...changes, ...(hiding && { hide: ["page"] }) }), "settings" as const].filter((feature) => !user.featuresUsed.includes(feature));
  if (features.length) await store.addFeatures(db, user.id, "featuresUsed", features);
  const body = JSON.stringify({ ...changes, ...(hiding && { hid: ids(hiding.hid), showed: ids(hiding.showed) }) });
  await store.logMessage(db, { userId: user.id, direction: "in", kind: "settings", channel, body, actions: "updateUser", createdAt: now });
  return [...Object.keys(changes), ...(hiding ? ["hidden"] : [])];
}

// A person's settings as the app shows them (#1335): the page's, and what they hid from Canvas.
export function appSettings(user: store.User) {
  const { classes = [], groups = [], types = [] } = user.muted;
  return { ...formOf(user), hiddenCourses: classes, hiddenGroups: groups, hiddenTypes: types };
}

// Saves what the app changed, by the page's own rules. Returns the problems, in words for the person.
export async function saveAppSettings(db: D1Database, user: store.User, now: Date, change: Record<string, unknown>, pull: Pull): Promise<string[]> {
  const lists = (await store.findConnection(db, user.id, "canvas")) ? await canvasLists(db, user, now) : null;
  const { hiddenCourses, hiddenGroups, hiddenTypes, showClass, days, ...fields } = { ...appSettings(user), ...change };
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, String(value));
  for (const day of listOf(days)) data.append("days", String(day));
  if (showClass === true) data.set("showClass", "on");
  const { form, errors } = readForm(data, user, !!lists);
  const shown: Shown | null = lists && {
    classes: lists.courses.map((course) => course.id).filter((id) => !listOf(hiddenCourses).includes(id)),
    groups: lists.groups.map((group) => group.id).filter((id) => !listOf(hiddenGroups).includes(id)),
    types: HIDEABLE_TYPES.map((item) => item.type).filter((type) => !listOf(hiddenTypes).includes(type)),
    items: [],
  };
  await saveForm(db, user, now, { form, errors, lists, shown, channel: "app", pull });
  return Object.values(errors);
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function formOf(user: store.User): Form {
  return {
    sendTime: user.sendTime,
    timeZone: user.timeZone,
    days: [0, 1, 2, 3, 4, 5, 6].filter((day) => !user.skipDays.includes(day)),
    greeting: user.greeting && !isBlocked(user.greeting) ? user.greeting : "",
    name: user.name && !isBlocked(user.name) ? user.name : "",
    maxItems: user.maxItems ?? DEFAULT_MAX_ITEMS,
    lookAheadDays: user.lookAheadDays,
    showClass: user.showClass ?? DEFAULT_SHOW_CLASS,
  };
}

// The form as sent, checked by the same rules as a text: anything out of range keeps the saved setting.
function readForm(data: FormData, user: store.User, canvas: boolean): { form: Form; errors: Errors } {
  const saved = formOf(user);
  const text = (name: string) => (typeof data.get(name) === "string" ? (data.get(name) as string).trim() : "");
  const whole = (name: string, min: number, max: number, fallback: number) => {
    const value = Number(text(name));
    return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  };
  const form: Form = {
    sendTime: TIME.test(text("sendTime")) ? text("sendTime") : saved.sendTime,
    timeZone: isTimeZone(text("timeZone")) ? text("timeZone") : saved.timeZone,
    days: [...new Set(data.getAll("days").map(Number))].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).sort(),
    greeting: text("greeting").slice(0, 100),
    name: text("name").slice(0, 100),
    maxItems: whole("maxItems", 0, MAX_ITEMS, saved.maxItems),
    lookAheadDays: whole("lookAheadDays", 1, MAX_DAYS_AHEAD, saved.lookAheadDays),
    showClass: canvas ? data.get("showClass") === "on" : saved.showClass,
  };
  const errors: Errors = {};
  if (!form.days.length) errors.days = "Pick at least one day. To stop all texts, text STOP.";
  // A greeting or name by the same rule as a text's, without the punctuation around it ("Hey!" is "Hey"). A greeting
  // starts with a capital, as by text; a name stays as typed.
  for (const field of ["greeting", "name"] as const) {
    if (!form[field]) continue;
    const max = field === "greeting" ? GREETING_WORDS : NAME_WORDS;
    const words = shortWords(form[field], max);
    if (!words) errors[field] = `Use up to ${max} words, with letters only, like ${field === "name" ? '"Sam"' : '"Hey"'}.`;
    else if (isBlocked(words)) errors[field] = `That ${field} can't be used. Try another.`;
    else form[field] = field === "greeting" ? words[0].toUpperCase() + words.slice(1) : words;
  }
  return { form, errors };
}

// Only what differs from the student's settings now, so everything they leave alone keeps following its default.
function changed(form: Form, user: store.User, canvas: boolean): Settings {
  const saved = formOf(user);
  const skipDays = [0, 1, 2, 3, 4, 5, 6].filter((day) => !form.days.includes(day));
  return {
    ...(form.sendTime !== saved.sendTime && { sendTime: form.sendTime }),
    ...(form.timeZone !== saved.timeZone && { timeZone: form.timeZone }),
    ...(form.days.join() !== saved.days.join() && { skipDays }),
    // Compared as saved: "Good morning" is saved as none, so leaving it in the field is no change (reflect 2026-11-12:
    // every later save logged it again).
    ...((savedGreeting(form.greeting) ?? "") !== saved.greeting && { greeting: form.greeting }),
    ...(form.name !== saved.name && { name: form.name }),
    ...(form.maxItems !== saved.maxItems && { maxItems: form.maxItems }),
    ...(form.lookAheadDays !== saved.lookAheadDays && { lookAheadDays: form.lookAheadDays }),
    ...(canvas && form.showClass !== saved.showClass && { showClass: form.showClass }),
  };
}

// The classes, groups and kinds that show on the list now, from the student's hidden list; no hidden item is checked.
function shownOf(user: store.User, lists: CanvasLists): Shown {
  return {
    classes: lists.courses.filter((course) => !user.muted.classes?.includes(course.id)).map((course) => course.id),
    groups: lists.groups.filter((group) => !user.muted.groups?.includes(group.id)).map((group) => group.id),
    types: HIDEABLE_TYPES.filter((item) => !user.muted.types?.includes(item.type)).map((item) => item.type),
    items: [],
  };
}

async function canvasLists(db: D1Database, user: store.User, now: Date): Promise<CanvasLists> {
  const { courses, groups } = await store.listCourses(db, user.id);
  return { courses, groups, items: await store.listHiddenEvents(db, user.id, now) };
}

// The checked boxes, kept only where they name the student's own classes, groups, kinds and hidden items.
function readShown(data: FormData, lists: CanvasLists): Shown {
  const checked = (name: string) => new Set(data.getAll(name).map(String));
  const [classes, groups, types, items] = ["classes", "groups", "types", "items"].map(checked);
  return {
    classes: lists.courses.map((course) => course.id).filter((id) => classes.has(String(id))),
    groups: lists.groups.map((group) => group.id).filter((id) => groups.has(String(id))),
    types: HIDEABLE_TYPES.map((item) => item.type).filter((type) => types.has(type)),
    items: lists.items.map((item) => item.id).filter((id) => items.has(id)),
  };
}

// Hides what was unchecked and shows what was checked, through the same step as "hide" and "show" by text. Anything
// hidden that the page doesn't list (a class from an old term, a legacy item) is left as it is.
async function saveShown(db: D1Database, user: store.User, lists: CanvasLists, shown: Shown): Promise<{ hid: Matched; showed: Matched; pull: boolean } | null> {
  const before = shownOf(user, lists);
  // Those whose box went from unchecked to checked (show) or checked to unchecked (hide).
  const flipped = <T>(all: T[], id: (each: T) => number | string, was: (number | string)[], now: (number | string)[], show: boolean) =>
    all.filter((each) => was.includes(id(each)) !== show && now.includes(id(each)) === show);
  const matched = (show: boolean): Matched => ({
    classes: flipped(lists.courses, (course) => course.id, before.classes, shown.classes, show),
    groups: flipped(lists.groups, (group) => group.id, before.groups, shown.groups, show),
    types: flipped(HIDEABLE_TYPES, (item) => item.type, before.types, shown.types, show),
    items: show ? lists.items.filter((item) => shown.items.includes(item.id)) : [],
    unknown: [],
  });
  const hid = matched(false);
  const showed = matched(true);
  const any = (each: Matched) => each.classes.length + each.groups.length + each.types.length + each.items.length > 0;
  if (!any(hid) && !any(showed)) return null;
  const hidPull = any(hid) && (await saveHiding(db, user, hid, true));
  const showPull = any(showed) && (await saveHiding(db, user, showed, false));
  return { hid, showed, pull: hidPull || showPull };
}

// What changed, by ID, for the student's thread.
function ids(matched: Matched) {
  return {
    classes: matched.classes.map((course) => course.id),
    groups: matched.groups.map((group) => group.id),
    types: matched.types.map((item) => item.type),
    items: matched.items.map((item) => item.id),
  };
}

async function settingsBody(
  db: D1Database,
  user: store.User,
  now: Date,
  lists: CanvasLists | null,
  form: Form,
  shown: Shown | null,
  errors: Errors,
  saved = false,
): Promise<string> {
  const problems = Object.entries(errors) as [keyof Form, string][];
  const summary = problems.length
    ? `<div class="problems" role="alert"><h2>Fix ${problems.length === 1 ? "this" : "these"} to save</h2><ul>${problems
        .map(([field, message]) => `<li><a href="#${field === "days" ? "day0" : field}">${LABELS[field]}: ${escapeHtml(message)}</a></li>`)
        .join("")}</ul></div>`
    : "";
  return `<h1>Your settings</h1>
${saved ? `<p class="saved" role="status">Saved. Your next list is below.</p>` : ""}${summary}
<form method="post">
<h2>Your daily list</h2>
${field("sendTime", `<input type="time" id="sendTime" name="sendTime" value="${form.sendTime}" required>`, errors)}
${field("timeZone", select("timeZone", zoneOptions(form.timeZone), form.timeZone), errors)}
<fieldset${errors.days ? ` aria-describedby="days-error"` : ""}>
<legend>${LABELS.days}</legend>
${errors.days ? `<p class="error" id="days-error">${escapeHtml(errors.days)}</p>` : ""}
${DAYS.map((day, index) => `<label class="check"><input type="checkbox" id="day${index}" name="days" value="${index}"${form.days.includes(index) ? " checked" : ""}> ${day}</label>`).join("\n")}
</fieldset>
${field(
  "greeting",
  `<input type="text" id="greeting" name="greeting" value="${escapeHtml(form.greeting)}" maxlength="30" autocomplete="off" aria-describedby="greeting-hint${errors.greeting ? " greeting-error" : ""}">`,
  errors,
  `Leave it empty to follow your list's time, like "Good morning".`,
)}
${field("name", `<input type="text" id="name" name="name" value="${escapeHtml(form.name)}" maxlength="30" autocomplete="nickname" aria-describedby="name-hint${errors.name ? " name-error" : ""}">`, errors, "What your list calls you. Leave it empty for none.")}
${field("maxItems", select("maxItems", [[0, "No limit"], ...range(1, MAX_ITEMS).map((n) => [n, String(n)] as [number, string])], form.maxItems), errors)}
${field("lookAheadDays", select("lookAheadDays", range(1, MAX_DAYS_AHEAD).map((n) => [n, n === 1 ? "1 (just today)" : String(n)] as [number, string]), form.lookAheadDays), errors)}
${lists && shown ? canvasSection(lists, shown, form.showClass, user.timeZone) : ""}
<button type="submit">Save</button>
</form>
<div id="preview">
${await previewSection(db, user, now)}
</div>
<p id="status" class="status" role="status" hidden></p>
<script>${AUTOSAVE}</script>`;
}

// Autosave (Mr. Levine, 2026-11-10): each field saves once it's changed, after a short pause, so several quick changes
// save together; a text field when it's left, never mid-word. The time saves only when its field is left: typing 7:30
// passes through 7:03 (each save moves the next list). "Saved" stays in a status line
// at the bottom of the screen rather than a toast that fades, so a screen reader and a distracted reader both get it.
// Each save brings back the preview of the next list. Without the script, the Save button still sends the form.
const AUTOSAVE = `
const form = document.querySelector("form"), status = document.getElementById("status"), preview = document.getElementById("preview");
const time = form.elements.sendTime;
let timer, lastTime = time.value, queue = Promise.resolve();
form.querySelector('button[type="submit"]').hidden = true;
status.hidden = false;
status.textContent = "Changes save on their own.";
form.addEventListener("change", (event) => { if (event.target !== time) later(); });
time.addEventListener("blur", () => { if (time.value !== lastTime) later(); });
form.addEventListener("submit", (event) => { event.preventDefault(); later(0); });
// A field focused just above the bottom edge counts as on screen, under the status line: scroll it clear.
form.addEventListener("focusin", (event) => {
  const covered = event.target.getBoundingClientRect().bottom - status.getBoundingClientRect().top;
  if (covered > -8) window.scrollBy(0, covered + 16);
});
// One save at a time, in order, so a slow one (a Canvas pull) never lands after a newer one.
function later(wait = 600) { clearTimeout(timer); timer = setTimeout(() => { queue = queue.then(save); }, wait); }
async function save() {
  lastTime = time.value;
  status.textContent = "Saving...";
  try {
    const response = await fetch(location.pathname, { method: "POST", body: new FormData(form), headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(response.status);
    const answer = await response.json();
    for (const id of ["sendTime", "timeZone", "days", "greeting", "name", "maxItems", "lookAheadDays", "showClass"]) showError(id, answer.errors[id]);
    preview.innerHTML = answer.preview;
    const problems = Object.values(answer.errors);
    status.textContent = problems.length ? (answer.saved.length ? "Saved, except " : "Not saved. ") + problems.join(" ") : "Saved.";
  } catch {
    status.textContent = "Couldn't save. Check your connection, then change it again.";
  }
}
// A field's problem in words next to it, the field marked invalid and pointing to it, or all of that cleared.
function showError(id, message) {
  const control = id === "days" ? form.querySelector("fieldset") : form.elements[id];
  if (!control) return;
  const errorId = id + "-error";
  let note = document.getElementById(errorId);
  const described = (control.getAttribute("aria-describedby") || "").split(" ").filter((each) => each && each !== errorId);
  if (message) {
    if (!note) {
      note = document.createElement("p");
      note.className = "error";
      note.id = errorId;
      if (id === "days") control.querySelector("legend").after(note); else control.before(note);
    }
    note.textContent = message.slice(message.indexOf(": ") + 2);
    described.push(errorId);
    if (id !== "days") control.setAttribute("aria-invalid", "true");
  } else {
    note?.remove();
    control.removeAttribute("aria-invalid");
  }
  if (described.length) control.setAttribute("aria-describedby", described.join(" ")); else control.removeAttribute("aria-describedby");
}`;

// A labeled control, with its hint and error under the label. A control with a hint or error names them itself.
function field(id: keyof Form, control: string, errors: Errors, hint?: string): string {
  const error = errors[id];
  const described = !hint && error ? control.replace(/^<(\w+)/, `<$1 aria-describedby="${id}-error"`) : control;
  const invalid = error ? described.replace(/^<(\w+)/, `<$1 aria-invalid="true"`) : described;
  return `<div class="field">
<label for="${id}">${LABELS[id]}</label>
${hint ? `<p class="hint" id="${id}-hint">${escapeHtml(hint)}</p>` : ""}${error ? `<p class="error" id="${id}-error">${escapeHtml(error)}</p>` : ""}
${invalid}
</div>`;
}

// The Canvas part: class names on or off, then a box for each class, group and kind (checked shows on the list), and
// each single item the student hid, to bring back.
function canvasSection(lists: CanvasLists, shown: Shown, showClass: boolean, timeZone: string): string {
  return `<h2>Canvas</h2>
<label class="check"><input type="checkbox" id="showClass" name="showClass"${showClass ? " checked" : ""}> ${LABELS.showClass}</label>
${boxes("classes", "Classes", "Uncheck a class to hide its items from your list.", lists.courses.map((course) => [String(course.id), classLabel(course), classTitle(course)]), shown.classes.map(String))}
${lists.groups.length ? boxes("groups", "Groups", "Uncheck a group to hide its items.", lists.groups.map((group) => [String(group.id), group.name, ""]), shown.groups.map(String)) : ""}
${boxes("types", "Kinds of items", "Uncheck a kind to hide it from every class.", HIDEABLE_TYPES.map((item) => [item.type, item.name[0].toUpperCase() + item.name.slice(1), ""]), shown.types)}
${lists.items.length ? boxes("items", "Items you hid", "Check one to bring it back.", lists.items.map((item) => [item.id, eventLine(item, timeZone), ""]), shown.items) : ""}`;
}

// A class's title, for the line under its code (Mr. Levine, 2026-11-10): Canvas's name without the code it often
// repeats, so "MAC 2233 - CRN 12345 - Elementary Calculus I" is "Elementary Calculus I" (our partner school's), and "BSC1010L:
// Biological Principles Mastercourse" is "Biological Principles Mastercourse" (FAU). Empty when the name says no more
// than the code ("ECOS - Communication" under itself).
export function classTitle(course: store.Course): string {
  const label = classLabel(course);
  const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const parts = course.name.split(" - ").map((part) => part.trim());
  let title = course.name.trim();
  // Our partner school's "CODE - CRN 12345 - Title": the last part, when the first is the code.
  if (parts.length > 1 && squash(parts[0]) === squash(label.split(" - ")[0])) title = parts[parts.length - 1];
  else {
    // "BSC 6936-020: Biology Seminar" under "BSC6936 020 21265": a code-like start (with a digit) before ":" that the
    // code begins with, or that begins with the code.
    const colon = title.match(/^([^:]{2,40}):\s*(.+)$/);
    if (colon && /\d/.test(colon[1]) && (squash(label).startsWith(squash(colon[1])) || squash(colon[1]).startsWith(squash(label)))) title = colon[2];
  }
  return squash(label).includes(squash(title)) || squash(course.code).includes(squash(title)) ? "" : title;
}

// A group of checkboxes with a legend and a hint. Each option is [value, label, a second line or ""].
function boxes(name: string, legend: string, hint: string, options: [string, string, string][], checked: string[]): string {
  if (!options.length) return "";
  return `<fieldset aria-describedby="${name}-hint">
<legend>${legend}</legend>
<p class="hint" id="${name}-hint">${hint}</p>
${options
  .map(
    ([value, label, more], index) =>
      `<label class="check"><input type="checkbox" id="${name}-${index}" name="${name}" value="${escapeHtml(value)}"${checked.includes(value) ? " checked" : ""}> <span>${escapeHtml(label)}${more ? `<small>${escapeHtml(more)}</small>` : ""}</span></label>`,
  )
  .join("\n")}
</fieldset>`;
}

function select(id: string, options: [string | number, string][], value: string | number): string {
  return `<select id="${id}" name="${id}">${options
    .map(([option, label]) => `<option value="${escapeHtml(String(option))}"${option === value ? " selected" : ""}>${escapeHtml(label)}</option>`)
    .join("")}</select>`;
}

function zoneOptions(current: string): [string, string][] {
  return ZONES.some(([zone]) => zone === current) ? ZONES : [[current, current], ...ZONES];
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

// The next list as it will go out, built as of its send time from what's saved now (Canvas updates it before sending).
// A list that's due (a new time that already passed today) is going out now, unless today's already went.
// The next daily list, or null when every day is skipped. `due` is going out now; `unchanged` won't be sent, since a quiet
// list goes out once, then not again until it would say something different (see sendDigest).
export async function nextList(db: D1Database, user: store.User, now: Date): Promise<{ at: Date; due: boolean; unchanged: boolean; digest: Digest } | null> {
  const due = user.nextSendAt && Date.parse(user.nextSendAt) <= now.getTime() && !(await store.sentOn(db, user.id, localDate(now, user.timeZone)));
  const saved = user.nextSendAt && Date.parse(user.nextSendAt) > now.getTime() ? new Date(user.nextSendAt) : null;
  const at = due ? now : (saved ?? nextSendAt(user, now));
  if (!at) return null;
  const digest = await buildDigest(db, user, at, { preview: true });
  return { at, due: !!due, unchanged: !!digest.quiet && digest.quiet === user.quietKey, digest };
}

async function previewSection(db: D1Database, user: store.User, now: Date): Promise<string> {
  const next = await nextList(db, user, now);
  if (!next) return `<h2>Your next list</h2>\n<p>No list is coming: every day is skipped.</p>`;
  const { at, due, unchanged, digest } = next;
  return `<h2>Your next list</h2>
<p>${due ? "Going out now" : escapeHtml(formatForUser(at, user.timeZone))}${unchanged ? ". It won't be sent: it says the same as your last one, so I'll stay quiet until something comes up." : ""}</p>
<div class="text">${escapeHtml(digest.body)}</div>`;
}


function isTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

const EXPIRED = `<h1>This link has expired</h1><p>Links work for 20 hours. Text "settings" to MyTextMate for a new one.</p>`;
const OPTED_OUT = `<h1>Your texts are off</h1><p>You texted STOP, so MyTextMate isn't sending you anything. Text START to turn them back on.</p>`;

// Like the Canvas pages: the token is in the address, so no page sends it on (no-referrer), none is cached or indexed,
// and only this page's own style applies. The form posts only to itself. The preview card says nothing about the
// student. `title` goes before the page's name, so a screen reader hears "Saved" or what to fix first.
function page(body: string, { status = 200, title }: { status?: number; title?: string } = {}): Response {
  const nonce = newToken();
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${ICON_LINKS}
<title>${title ? `${escapeHtml(title)} - ` : ""}Your MyTextMate settings</title>
<meta property="og:title" content="Your MyTextMate settings">
<meta property="og:description" content="See your settings and how your next list will look.">
<meta property="og:site_name" content="MyTextMate">
<style nonce="${nonce}">
  body { font: 18px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 32rem; padding: 1.5rem 1rem; color: #1a1a1a; background: #fff; }
  h1 { font-size: 1.5rem; }
  h2 { font-size: 1.2rem; margin-top: 2rem; }
  .field { margin-bottom: 1.25rem; }
  label { display: block; font-weight: 600; margin-bottom: 0.35rem; }
  input[type="text"], input[type="time"], select { box-sizing: border-box; width: 100%; min-height: 2.75rem; font: inherit; padding: 0.5rem 0.75rem; border: 1px solid #767676; border-radius: 0.5rem; background: #fff; color: inherit; }
  fieldset { border: 0; padding: 0; margin: 0 0 1.25rem; }
  legend { font-weight: 600; padding: 0; margin-bottom: 0.35rem; }
  label.check { display: flex; align-items: center; gap: 0.6rem; font-weight: normal; min-height: 2.75rem; margin: 0; }
  label.check input { width: 1.4rem; height: 1.4rem; margin: 0; }
  .hint { margin: 0 0 0.35rem; color: #555; font-size: 0.9rem; }
  label.check small { display: block; color: #555; font-size: 0.85rem; }
  label.check span { padding: 0.35rem 0; }
  .error { margin: 0 0 0.35rem; color: #b3261e; font-weight: 600; }
  .field [aria-invalid="true"] { border: 2px solid #b3261e; }
  .problems { border: 2px solid #b3261e; border-radius: 0.5rem; padding: 0 1rem; margin-bottom: 1rem; }
  .problems a { color: #b3261e; }
  .saved { border-left: 4px solid #146c2e; padding: 0.5rem 0.75rem; background: #e6f4ea; color: #0d4a1f; }
  button { width: 100%; min-height: 2.75rem; font: inherit; font-weight: 600; padding: 0.75rem; border: 0; border-radius: 0.5rem; background: #0b57d0; color: #fff; cursor: pointer; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; background: #e9e9eb; border-radius: 1rem; padding: 0.75rem 1rem; }
  /* iPhone Safari gives a time field a built-in minimum width, wider than the others (Mr. Levine, 2026-11-10). */
  input[type="time"] { -webkit-appearance: none; appearance: none; min-width: 0; max-width: 100%; display: block; text-align: left; }
  input[type="time"]::-webkit-date-and-time-value { text-align: left; }
  /* The autosave status stays at the bottom of the screen; focused fields scroll clear of it. */
  html { scroll-padding-bottom: 4rem; }
  .status { position: sticky; bottom: 0; margin: 1.5rem -1rem 0; padding: 0.75rem 1rem; background: #fff; border-top: 1px solid #767676; font-weight: 600; }
  /* A time box keeps focus in its own hour and minute parts, where :focus stops matching it, so :focus-within too. */
  input:focus, input:focus-within, select:focus, button:focus-visible, a:focus-visible { outline: 3px solid #0b57d0; outline-offset: 2px; }
  @media (prefers-color-scheme: dark) {
    input:focus, input:focus-within, select:focus, button:focus-visible, a:focus-visible { outline-color: #8ab4f8; }
    body { color: #eee; background: #121212; }
    input[type="text"], input[type="time"], select { background: #1e1e1e; border-color: #8f8f8f; color-scheme: dark; }
    .hint, label.check small { color: #bbb; }
    .error, .problems a { color: #f2b8b5; }
    .field [aria-invalid="true"], .problems { border-color: #f2b8b5; }
    .saved { background: #0f2e18; color: #c4eed0; border-color: #6dd58c; }
    button { background: #8ab4f8; color: #121212; }
    .text { background: #2c2c2e; }
    .status { background: #121212; border-color: #8f8f8f; }
  }
</style>
</head>
<body>
${body.replace("<script>", `<script nonce="${nonce}">`)}
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; img-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
