// What an owner sees (heyyy ADR 0010): their site page, and the banner that says how a request went.
// No plumbing here: builds, commits and check reports go to the logs.
import { cookie } from "./auth.ts";
import { MAX_REQUEST } from "./change.ts";
import { ago, type ChangeRecord } from "./history.ts";
import type { Site } from "./owner-sites.ts";
import { STEP_LABELS, type RequestRow, type Step } from "./requests.ts";
import { escape } from "./page.ts";

// How the last request went, shown once on the site page after a redirect.
export type Flash =
  | { kind: "done"; text: string }
  | { kind: "miss"; text: string }
  | { kind: "error"; text: string }
  | { kind: "notlive"; text: string };

const FLASH_COOKIE = "heyyy_flash";
const KINDS = new Set(["done", "miss", "error", "notlive"]);

export function siteUrl(name: string): string {
  return `https://${name}.heyyy.website/`;
}

// A 303 back to the site page, carrying how it went. The cookie only reaches that site's page, for two minutes.
export function backToSite(name: string, flash: Flash): Response {
  const value = encodeURIComponent(JSON.stringify(flash));
  return new Response(null, {
    status: 303,
    headers: { location: `/sites/${name}`, "set-cookie": `${FLASH_COOKIE}=${value}; Path=/sites/${name}; HttpOnly; Secure; SameSite=Lax; Max-Age=120` },
  });
}

export function readFlash(request: Request): Flash | null {
  const raw = cookie(request, FLASH_COOKIE);
  if (!raw) return null;
  try {
    const value = JSON.parse(decodeURIComponent(raw)) as { kind?: unknown; text?: unknown };
    if (typeof value.kind !== "string" || !KINDS.has(value.kind) || typeof value.text !== "string") return null;
    return { kind: value.kind, text: value.text.slice(0, 500) } as Flash;
  } catch {
    return null;
  }
}

export function clearFlash(name: string): string {
  return `${FLASH_COOKIE}=; Path=/sites/${name}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function banner(site: Site, flash: Flash | null): string {
  if (!flash) return "";
  const live = `<a href="${siteUrl(site.name)}" target="_blank" rel="noopener">See it live<span class="visually-hidden"> (opens in a new tab)</span></a>`;
  switch (flash.kind) {
    case "done":
      return `<div class="banner" role="status"><p><strong>Done!</strong> ${escape(flash.text)}</p><p>${live}</p></div>`;
    case "miss":
      return `<div class="banner" role="alert"><p><strong>heyyy can't do that yet.</strong> ${escape(flash.text)}</p><p>Nothing on your site changed.</p></div>`;
    case "error":
      return `<div class="banner" role="alert"><p><strong>That didn't work.</strong> ${escape(flash.text)}</p></div>`;
    case "notlive":
      return `<div class="banner" role="alert"><p><strong>Your change is saved, but it isn't live yet.</strong> ${escape(flash.text)}</p>
<form method="post" action="/sites/${escape(site.name)}/publish"><button type="submit">Try again</button></form></div>`;
  }
}

// The site page: one box to ask for a change, then the site itself. Until the start quiz is done, the quiz
// takes the box's place (#169). The box comes first so a phone shows it
// without scrolling; on a laptop the preview sits on the left (page.ts).
export function sitePage(site: Site, flash: Flash | null, siteCount: number, changes: ChangeRecord[] = [], now = Date.now(), quiz?: string): string {
  const others = siteCount > 1 ? `<p><a href="/">All your sites</a></p>\n` : "";
  const ideas = changes.length ? IDEAS : NEW_SITE_IDEAS;
  return `<h1>${escape(site.title)}</h1>
${banner(site, flash)}
<div class="site">
${quiz ? `<div class="ask">\n${quiz}\n</div>\n` : askForm(site, ideas)}<div class="preview">
<iframe src="${siteUrl(site.name)}" title="Preview of ${escape(site.title)}" loading="lazy"></iframe>
<p><a href="${siteUrl(site.name)}" target="_blank" rel="noopener">${escape(site.name)}.heyyy.website<span class="visually-hidden"> (opens in a new tab)</span></a></p>
</div>
${history(changes, now)}
</div>
${others}${quiz ? "" : CHIPS_SCRIPT}`;
}

function askForm(site: Site, ideas: string[]): string {
  return `<form method="post" action="/sites/${escape(site.name)}/change" class="ask">
<label for="request">What should change?</label>
<input id="request" name="request" type="text" maxlength="${MAX_REQUEST}" required placeholder="${escape(ideas[0])}" autocomplete="off">
<div class="chips" role="group" aria-label="Ideas to try" hidden>
${ideas.map((idea) => `<button type="button" class="chip" data-request="${escape(idea)}">${escape(idea)}</button>`).join("\n")}
</div>
<button type="submit">Ask heyyy</button>
</form>
`;
}

// Things heyyy can do today. Nothing here needs a photo upload or a payment, which heyyy can't do yet.
const NEW_SITE_IDEAS = ["Write a short welcome about us", "Add our opening hours", "Change the colors to green and white"];
const IDEAS = ["Add an About page", "Add a contact section with our email", "Make the welcome friendlier"];

// Chips fill the box and put the cursor there. They only show when this runs, so without it nothing is broken.
const CHIPS_SCRIPT = `<script>
for (const chips of document.querySelectorAll(".chips")) {
  chips.hidden = false;
  chips.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-request]");
    if (!chip) return;
    const box = chips.closest("form").querySelector("input[name=request]");
    box.value = chip.dataset.request;
    box.focus();
  });
}
</script>`;

function history(changes: ChangeRecord[], now: number): string {
  if (changes.length === 0) return "";
  return `<div class="history">
<h2>Recent changes</h2>
<ul>
${changes.map((change) => `<li>${escape(change.summary)} <span class="muted">${ago(change.created_at, now)}</span></li>`).join("\n")}
</ul>
</div>`;
}

// The waiting page (#162): what heyyy is doing now, checked every two seconds until the request finishes,
// then on to the site page's banner. It keeps working if the tab closes: the request runs in the background.
export function waitingBody(row: RequestRow, next: string): string {
  const label = STEP_LABELS[row.step as Exclude<Step, "finished">] ?? "Working on it";
  const json = `/sites/${escape(row.site_name)}/requests/${escape(row.id)}.json`;
  return `<h1>Working on it</h1>
<p class="muted">You asked: “${escape(row.request)}”</p>
<ol class="steps" id="steps">
${STEPS.map((step) => stepItem(step, row.step)).join("\n")}
</ol>
<p class="visually-hidden" role="status" aria-live="polite" id="step">${escape(label)}…</p>
<p>This takes about a minute. You can close this page; heyyy keeps going, and your site page will show how it went.</p>
<p><a href="${escape(next)}">Back to your site</a></p>
<noscript><meta http-equiv="refresh" content="5"></noscript>
<script>
(async () => {
  const order = ${JSON.stringify(STEPS)};
  const marks = ${JSON.stringify(MARKS)};
  const status = document.getElementById("step");
  const show = (current) => {
    const at = order.indexOf(current);
    for (const item of document.querySelectorAll("#steps li")) {
      const i = order.indexOf(item.dataset.step);
      const state = i < at ? "done" : i === at ? "now" : "next";
      if (item.className === state) continue;
      item.className = state;
      item.querySelector(".mark").textContent = marks[state].mark;
      item.querySelector(".state").textContent = marks[state].said;
      if (state === "now") item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    }
  };
  for (;;) {
    await new Promise((wait) => setTimeout(wait, 2000));
    try {
      const now = await (await fetch(${JSON.stringify(json)}, { cache: "no-store" })).json();
      if (now.finished) return location.replace(now.next);
      show(now.step);
      // Announced once per step, not on every check.
      if (status.textContent !== now.label + "…") status.textContent = now.label + "…";
    } catch {
      // A dropped connection: try again on the next tick.
    }
  }
})();
</script>`;
}

const STEPS = ["reading", "changing", "checking", "publishing"] as const;

// What each state looks like, and what a screen reader hears after the step's name.
const MARKS = {
  done: { mark: "✓", said: ", done" },
  now: { mark: "●", said: ", happening now" },
  next: { mark: "○", said: "" },
};

function stepItem(step: (typeof STEPS)[number], current: Step): string {
  const at = STEPS.indexOf(current as (typeof STEPS)[number]);
  const i = STEPS.indexOf(step);
  const state = current === "finished" || i < at ? "done" : i === at ? "now" : "next";
  const mark = MARKS[state];
  return `<li data-step="${step}" class="${state}"${state === "now" ? ` aria-current="step"` : ""}><span class="mark" aria-hidden="true">${mark.mark}</span> ${STEP_LABELS[step]}<span class="state visually-hidden">${mark.said}</span></li>`;
}

// Owners with two or more sites pick one.
export function sitePicker(sites: Site[]): string {
  return `<h1>Your sites</h1>
<ul class="sites">
${sites.map((site) => `<li class="card"><a href="/sites/${escape(site.name)}"><strong>${escape(site.title)}</strong></a><br><span class="muted">${escape(site.name)}.heyyy.website</span></li>`).join("\n")}
</ul>`;
}
