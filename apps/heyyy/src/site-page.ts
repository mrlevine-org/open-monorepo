// What an owner sees (heyyy ADR 0010): their site page, and the banner that says how a request went.
// No plumbing here: builds, commits and check reports go to the logs.
import { cookie } from "./auth.ts";
import { MAX_REQUEST } from "./change.ts";
import { ago, changeLine, type ChangeRecord } from "./history.ts";
import { MAX_SITES, type Site } from "./owner-sites.ts";
import { filedState, partLabel, STEP_LABELS, type RequestRow, type Step } from "./requests.ts";
import { escape } from "./page.ts";

// How the last request went, shown once on the site page after a redirect.
export type Flash =
  | { kind: "done"; text: string; undo?: UndoOffer[] }
  | { kind: "miss"; text: string }
  | { kind: "error"; text: string }
  | { kind: "notlive"; text: string; undo?: UndoOffer[] }


// A change the banner offers to undo (#133).
export type UndoOffer = ChangeRecord & { id: number };

const FLASH_COOKIE = "heyyy_flash";
export const REPO = "mrlevine-org/open-monorepo";
export const ISSUES_URL = `https://github.com/${REPO}/issues`;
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

// A split request's message has more than one line (#175): the first goes beside the banner's heading, "- " lines
// become a list of what changed, and the rest are their own paragraphs.
function bannerLines(text: string): { lead: string; more: string } {
  const [first, ...rest] = text.split("\n");
  let more = "";
  let list: string[] = [];
  const endList = () => {
    if (list.length) more += `<ul>${list.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`;
    list = [];
  };
  for (const line of rest) {
    if (line.startsWith("- ")) {
      list.push(line.slice(2));
    } else {
      endList();
      more += `<p>${escape(line)}</p>`;
    }
  }
  endList();
  return { lead: escape(first), more };
}

// One Undo button for a change; with several changes each says which one it undoes.
function undoButtons(site: Site, undo: UndoOffer[] | undefined): string {
  if (!undo?.length) return "";
  return undo
    .map((change) => {
      const line = escape(changeLine(change));
      const label = undo.length === 1 ? `Undo<span class="visually-hidden"> “${line}”</span>` : `Undo “${line}”`;
      return `<form method="post" action="/sites/${escape(site.name)}/changes/${change.id}/undo"><button type="submit" class="quiet">${label}</button></form>`;
    })
    .join("\n");
}

function banner(site: Site, flash: Flash | null): string {
  if (!flash) return "";
  const { lead, more } = bannerLines(flash.text);
  const live = `<a href="${siteUrl(site.name)}" target="_blank" rel="noopener">See it live<span class="visually-hidden"> (opens in a new tab)</span></a>`;
  switch (flash.kind) {
    case "done":
      return `<div class="banner" role="status"><p><strong>Done!</strong> ${lead}</p>${more}<p>${live}</p>
${undoButtons(site, flash.undo)}</div>`;
    case "miss":
      return `<div class="banner" role="alert"><p><strong>heyyy can't do that yet.</strong> ${lead}</p>${more}<p>Nothing on your site changed.</p></div>`;
    case "error":
      return `<div class="banner" role="alert"><p><strong>That didn't work.</strong> ${lead}</p>${more}</div>`;
    case "notlive":
      return `<div class="banner" role="alert"><p><strong>Your change is saved, but it isn't live yet.</strong> ${lead}</p>${more}
<form method="post" action="/sites/${escape(site.name)}/publish"><button type="submit">Try again</button></form>
${undoButtons(site, flash.undo)}</div>`;
  }
}

// The site page: the click quiz to ask for a change (`ask`, from index.ts), then the site itself. Until the start
// quiz is done, its questions take the request's place (#169, #171). The box comes first so a phone shows it
// without scrolling; on a laptop the preview sits on the left (page.ts).
export function sitePage(site: Site, flash: Flash | null, siteCount: number, changes: ChangeRecord[], ask: string, now = Date.now()): string {
  // An owner with one site lands straight here, so this is their way to /new (#220).
  const links = [siteCount > 1 ? `<a href="/">All your sites</a>` : "", siteCount < MAX_SITES ? `<a href="/new">Make another site</a>` : ""].filter(Boolean);
  const others = links.length ? `<p>${links.join(" · ")}</p>\n` : "";
  return `<h1>${escape(site.title)}</h1>
${banner(site, flash)}
<div class="site">
<div class="ask">
${ask}
</div>
<div class="preview">
<iframe src="${siteUrl(site.name)}" title="Preview of ${escape(site.title)}" loading="lazy"></iframe>
<p><a href="${siteUrl(site.name)}" target="_blank" rel="noopener">${escape(site.name)}.heyyy.website<span class="visually-hidden"> (opens in a new tab)</span></a></p>
</div>
${history(changes, now)}
</div>
${others}`;
}

// In place of the request quiz while a request runs (#227): what heyyy is doing, and the way to watch it.
export function busyBlock(row: RequestRow): string {
  return `<h2>heyyy is working on “${escape(row.request)}”</h2>
<p><a href="/sites/${escape(row.site_name)}/requests/${escape(row.id)}">Watch it work</a></p>`;
}

function history(changes: ChangeRecord[], now: number): string {
  if (changes.length === 0) return "";
  return `<div class="history">
<h2>Recent changes</h2>
<ul>
${changes.map((change) => `<li>${escape(changeLine(change))} <span class="muted">${ago(change.created_at, now)}</span></li>`).join("\n")}
</ul>
</div>`;
}

// The waiting page (#162): what heyyy is doing now, checked every two seconds until the request finishes,
// then on to the site page's banner. It keeps working if the tab closes: the request runs in the background.
// A new site's first draft (#223) has no "You asked" (heyyy asked, not the owner) and no link back to a site that
// isn't built yet.
export function waitingBody(row: RequestRow, next: string, firstDraft = false): string {
  const label = STEP_LABELS[row.step as Exclude<Step, "finished">] ?? "Working on it";
  const json = `/sites/${escape(row.site_name)}/requests/${escape(row.id)}.json`;
  const intro = firstDraft
    ? `<h1>Making your site</h1>\n<p class="muted">heyyy is writing your first draft from your answers.</p>`
    : `<h1>Working on it</h1>\n<p class="muted">You asked: “${escape(row.request)}”</p>`;
  const after = firstDraft
    ? `<p>This takes about a minute. Stay and watch it come together.</p>`
    : `<p>This takes about a minute. You can close this page; heyyy keeps going, and your site page will show how it went.</p>
<p><a href="${escape(next)}">Back to your site</a></p>`;
  // A split request says which part is running (#175); the checklist starts again for each part.
  const part = partLabel(row);
  return `${intro}
<p class="part" id="part" role="status"${part ? "" : " hidden"}>${part ? escape(part) : ""}</p>
<ol class="steps" id="steps">
${STEPS.map((step) => stepItem(step, row.step)).join("\n")}
</ol>
<p class="visually-hidden" role="status" aria-live="polite" id="step">${escape(label)}…</p>
${after}
<noscript><meta http-equiv="refresh" content="5"></noscript>
<script>
(async () => {
  const order = ${JSON.stringify(STEPS)};
  const marks = ${JSON.stringify(MARKS)};
  const status = document.getElementById("step");
  const part = document.getElementById("part");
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
      if (now.part && part.textContent !== now.part) {
        part.textContent = now.part;
        part.hidden = false;
      }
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

// The waiting page of a request filed as an issue (#376, ADR 0022): what the agent is doing now, in its own words;
// then the owner's preview with Make it live (#374); then "Putting it live" until it is. Nothing is kept of the
// agent's work: the note is replaced each time. Try again and Get help come with their own slices.
export function filedBody(row: RequestRow, next: string, photos: string[] = [], error = "", help = false, held: string[] = []): string {
  const state = filedState(row);
  const site = escape(row.site_name);
  const issue = row.issue_number === null ? "" : ` <a href="${ISSUES_URL}/${row.issue_number}" target="_blank" rel="noopener">Request #${row.issue_number}<span class="visually-hidden"> (opens in a new tab)</span></a>`;
  // The photos sent with it, only for their owner until the change is live (ADR 0023).
  const sent = photos.length
    ? `\n<ul class="sent-photos" aria-label="Photos you sent">${photos.map((src, i) => `<li><img src="${escape(src)}" alt="Photo ${i + 1} of ${photos.length} you sent" width="96" height="96" loading="lazy"></li>`).join("")}</ul>`
    : "";
  const asked = `<p class="muted">You asked: “${escape(row.request)}”${issue}</p>${sent}`;
  // Photos held by the check (#633): what happened and what to do, right under the photos.
  const heldNotice = held.length
    ? `\n<div role="status" class="notice"><p>${held.map(escape).join(" ")}</p><p>To use it, crop or blur the faces and names and send it with a new request${help ? ", or tap Get help" : ""}.</p></div>`
    : "";
  const back = `<p><a href="${escape(next)}">Back to your site</a></p>`;
  const seeIt = `<a href="https://${site}.heyyy.website/" target="_blank" rel="noopener">See it<span class="visually-hidden"> (opens in a new tab)</span></a>`;
  if (state === "ready") {
    // A try that couldn't make the change says why; the change that was already waiting is still here (#377).
    const notice = error
      ? `<p role="alert" class="notice"><strong>That didn't work.</strong> ${escape(error)}</p>\n`
      : row.message
        ? `<p role="status" class="notice">${escape(row.message)} Your change from before is still waiting.</p>\n`
        : "";
    return `<h1>Your change is ready</h1>
${notice}${asked}${heldNotice}
<p><a class="button" href="https://${site}.heyyy.website/" target="_blank" rel="noopener">See it<span class="visually-hidden"> (opens in a new tab)</span></a></p>
<p>This is a preview: nobody else sees it until you make it live.</p>
<form method="post" action="/sites/${site}/requests/${escape(row.id)}/live"><button type="submit">Make it live</button></form>
<form method="post" action="/sites/${site}/requests/${escape(row.id)}/again" class="try-again">
<label for="again-note">Not quite right? What should be different?</label>
<textarea id="again-note" name="note" maxlength="${MAX_REQUEST}" required></textarea>
<button type="submit" class="quiet">Try again</button>
</form>${
      help
        ? `
<form method="post" action="/sites/${site}/requests/${escape(row.id)}/help" class="try-again">
<label for="help-note">Still stuck? Tell Mr. Levine what's wrong.</label>
<textarea id="help-note" name="note" maxlength="${MAX_REQUEST}" required></textarea>
<button type="submit" class="quiet">Get help</button>
</form>`
        : ""
    }
${back}`;
  }
  const heading = state === "approved" ? "Putting it live" : state === "reviewing" ? "Mr. Levine is checking your photos" : state === "helping" ? "Mr. Levine is looking at it" : "Working on it";
  const said =
    state === "approved"
      ? `Putting your change on your site. ${seeIt} while you wait.`
      : state === "reviewing"
        ? "Photos go on a public site and stay in its history for good, so Mr. Levine looks at each one first."
        : state === "helping"
          ? "Mr. Levine got your note and is fixing your change."
          : `${escape(row.note ?? "Sent to heyyy")}…`;
  const after =
    state === "approved"
      ? `<p>This takes a minute or two.</p>`
      : state === "reviewing"
        ? `<p>He's been texted. If he can't approve them, we'll email you. You can close this page.</p>`
        : state === "helping"
        ? `<p>He'll fix it and we'll email you when it's ready to look at again. You can close this page.</p>`
        : `<p>This takes a minute or two. You can close this page; heyyy keeps going, and we'll email you when your change is ready.</p>`;
  const json = `/sites/${site}/requests/${escape(row.id)}.json`;
  return `<h1>${heading}</h1>
${asked}${heldNotice}
<p class="note" id="note" role="status" aria-live="polite">${said}</p>
${after}
${back}
<noscript><meta http-equiv="refresh" content="5"></noscript>
<script>
(async () => {
  const shown = ${JSON.stringify(state)};
  const note = document.getElementById("note");
  for (;;) {
    await new Promise((wait) => setTimeout(wait, 3000));
    try {
      const now = await (await fetch(${JSON.stringify(json)}, { cache: "no-store" })).json();
      if (now.state !== shown) return location.reload();
      // Announced once per change, not on every check.
      if (shown === "working" && now.note && note.textContent !== now.note + "…") note.textContent = now.note + "…";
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
