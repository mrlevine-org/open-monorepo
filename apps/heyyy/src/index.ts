// heyyy.website. People sign in with an email link (#64, ADR 0002).

import {
  clearSessionCookie,
  endSession,
  normalizeEmail,
  ownerFor,
  redeemSignInLink,
  sendSignInLink,
  sessionCookie,
  type Database,
  type Mailer,
} from "./auth.ts";
import type { Owner } from "./auth.ts";
import type { Sandbox } from "@cloudflare/sandbox";
import { workersBrain, workersQuizBrain, type Ai } from "./ai.ts";
import { buildSite, type BuildBox, type BuildResult, type SiteRepos } from "./build.ts";
import { checkSite } from "./check.ts";
import { makeChange, MAX_REQUEST, type Brain, type EditBox } from "./change.ts";
import { answerFrom, clickQuiz } from "./click-quiz.ts";
import { recentChanges, recordChange } from "./history.ts";
import { ideasFor, saveIdeas } from "./ideas.ts";
import { createOwnerSite, MAX_SITES, ownsSite, sitesFor } from "./owner-sites.ts";
import { escape, html, text } from "./page.ts";
import { publishSite, type SiteStore } from "./publish.ts";
import { finishRequest, getRequest, result, setStep, startRequest, STEP_LABELS, type Step } from "./requests.ts";
import { backToSite, clearFlash, readFlash, sitePage, sitePicker, waitingBody, type Flash } from "./site-page.ts";
import { contextFor, FIRST_DRAFT, MAX_ANSWER, optionsFor, QUESTIONS, quizFor, saveAnswers, saveOptions, writeBrief, type QuizBrain } from "./quiz.ts";
import { r2Store } from "./r2-store.ts";
import { isReserved, serveSite, siteName, type SiteFiles } from "./serve.ts";
import type { Artifacts } from "./sites.ts";

// The build container and the store for built sites. worker.ts plugs in the real Sandbox; tests plug in fakes.
export const builder: { box(env: Env, name: string): BuildBox; editor(env: Env, name: string): EditBox; brain(env: Env): Brain; quizBrain(env: Env): QuizBrain; store(env: Env): SiteStore; files(env: Env): SiteFiles } = {
  box: () => {
    throw new Error("No build container here: the Sandbox only runs on Workers.");
  },
  editor: () => {
    throw new Error("No build container here: the Sandbox only runs on Workers.");
  },
  brain: (env) => workersBrain(env.AI),
  quizBrain: (env) => workersQuizBrain(env.AI),
  store: (env) => r2Store(env.SITES),
  files: (env) => r2Store(env.SITES),
};

export interface Env {
  AI: Ai;
  ARTIFACTS: Artifacts & SiteRepos;
  DB: Database;
  EMAIL: Mailer;
  SANDBOX: DurableObjectNamespace<Sandbox>;
  SITES: R2Bucket;
  // Runs each request in the background (worker.ts, #162).
  REQUESTS: { create(options: { id: string; params: { id: string } }): Promise<unknown> };
}

const SITE_PATH = /^\/sites\/([a-z0-9-]+)$/;
const CHANGE_PATH = /^\/sites\/([a-z0-9-]+)\/change$/;
const BRIEF_PATH = /^\/sites\/([a-z0-9-]+)\/brief$/;
const PUBLISH_PATH = /^\/sites\/([a-z0-9-]+)\/publish$/;
const REQUEST_PATH = /^\/sites\/([a-z0-9-]+)\/requests\/([0-9a-f-]{36})(\.json)?$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    // Session cookies are Secure, so every visit moves to https first.
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    // <name>.heyyy.website is that owner's site (#77); www goes to heyyy itself.
    const site = siteName(url.hostname);
    if (site && isReserved(site)) return Response.redirect(`https://heyyy.website${url.pathname}${url.search}`, 301);
    if (site) return serveSite(builder.files(env), site, request);
    if (request.method === "POST") {
      const change = CHANGE_PATH.exec(url.pathname);
      if (change) return changeSite(request, env, change[1]);
      const brief = BRIEF_PATH.exec(url.pathname);
      if (brief) return answerQuiz(request, env, brief[1]);
      const publish = PUBLISH_PATH.exec(url.pathname);
      if (publish) return republish(request, env, publish[1]);
      switch (url.pathname) {
        case "/sites":
          return newSite(request, env);
        case "/auth/email":
          return emailLink(request, url, env);
        case "/auth/email/verify":
          return verify(request, env);
        case "/auth/sign-out":
          return signOut(request, env);
        default:
          return text("Not found", 404);
      }
    }
    if (request.method !== "GET") return text("Method not allowed", 405);
    const page = SITE_PATH.exec(url.pathname);
    if (page) return showSite(request, env, page[1], url.searchParams.get("request"));
    const waiting = REQUEST_PATH.exec(url.pathname);
    if (waiting) return waitingPage(request, env, waiting[1], waiting[2], !!waiting[3]);
    switch (url.pathname) {
      case "/":
        return home(request, env);
      case "/auth/email/verify":
        return confirm(url);
      default:
        return text("Not found", 404);
    }
  },
};

const toHome = () => new Response(null, { status: 303, headers: { location: "/" } });

async function home(request: Request, env: Env): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (owner) return sitesHome(env, owner);
  return html(
    "heyyy",
    `<h1>Hey! Let's make your website.</h1>
<p>Tell heyyy what you'd like in plain English, and it changes your site for you.</p>
${emailForm()}`,
  );
}

// Signed in: straight to the one site, a choice of several, or a box to name the first (heyyy ADR 0010).
async function sitesHome(env: Env, owner: Owner, message = "", status = 200): Promise<Response> {
  const sites = await sitesFor(env.DB, owner);
  if (sites.length === 1 && !message) return new Response(null, { status: 303, headers: { location: `/sites/${sites[0].name}` } });
  const alert = message ? `<p role="alert"><strong>${escape(message)}</strong></p>\n` : "";
  const form =
    sites.length < MAX_SITES
      ? `<form method="post" action="/sites">
<label for="title">${sites.length ? "Make another site" : "What's your site called?"}</label>
<input id="title" name="title" type="text" maxlength="80" required placeholder="Grandma's Bakery">
<button type="submit">${sites.length ? "Make it" : "Make my site"}</button>
</form>`
      : "";
  if (sites.length === 0) {
    return html(
      "Welcome to heyyy",
      `<h1>Welcome! Let's make your site.</h1>
${alert}<p>Give it a name. You can change anything about it later, just by asking.</p>
${form}`,
      status,
      { signedIn: true },
    );
  }
  return html("Your sites", `${sitePicker(sites)}\n${alert}${form}`, status, { signedIn: true });
}

async function newSite(request: Request, env: Env): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const title = String((await request.formData()).get("title") ?? "");
  const result = await createOwnerSite(env.DB, env.ARTIFACTS, owner, title);
  if (!result.ok) return sitesHome(env, owner, result.reason, 400);
  // Publish the starting site straight away, so its page has something to preview.
  const live = await publish(env, result.site.name);
  return backToSite(
    result.site.name,
    live ? { kind: "done", text: "Your site is ready. Three quick questions first, so heyyy knows what it's for." } : { kind: "notlive", text: "heyyy made your site but couldn't put it online yet." },
  );
}

async function showSite(request: Request, env: Env, name: string, requestId: string | null): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const sites = await sitesFor(env.DB, owner);
  const site = sites.find((s) => s.name === name);
  if (!site) return text("Not found", 404);
  const cookieFlash = readFlash(request);
  const flash = cookieFlash ?? (requestId ? await requestFlash(env, owner, name, requestId) : null);
  const ask = (await quizBlock(env, owner, site)) ?? (await requestBlock(env, site));
  return html(site.title, sitePage(site, flash, sites.length, await recentChanges(env.DB, name), ask), 200, {
    signedIn: true,
    wide: true,
    headers: cookieFlash ? { "set-cookie": clearFlash(name) } : {},
  });
}

// The start quiz's next question, or null once it's done (#169). The AI writes each question's options once;
// they're kept, so a reload shows the same ones.
async function quizBlock(env: Env, owner: Owner, site: { name: string; title: string }): Promise<string | null> {
  const quiz = await quizFor(env.DB, site.name);
  if (quiz.finished) return null;
  const at = Math.min(quiz.answers.length, QUESTIONS.length - 1);
  let options = quiz.options;
  if (!options) {
    options = await optionsFor(builder.quizBrain(env), QUESTIONS[at], await contextFor(env.DB, owner.id, site.name, site.title, quiz.answers.slice(0, at)));
    await saveOptions(env.DB, site.name, options);
  }
  return clickQuiz({
    action: `/sites/${site.name}/brief`,
    step: `${at + 1} of ${QUESTIONS.length}`,
    question: QUESTIONS[at].ask,
    options,
    hidden: { question: String(at) },
    otherLabel: "Other",
    otherPlaceholder: "Type your own answer",
    maxOther: MAX_ANSWER,
  });
}

// The request area once the start quiz is done (#171, ADR 0014): the site's next ideas as a click quiz, and Other
// for any request.
async function requestBlock(env: Env, site: { name: string; title: string }): Promise<string> {
  return clickQuiz({
    action: `/sites/${site.name}/change`,
    question: `What's next for ${site.title}?`,
    options: await ideasFor(env.DB, site.name),
    otherLabel: "Other",
    otherPlaceholder: "Type any change",
    maxOther: MAX_REQUEST,
  });
}

// One answer to the start quiz. After the third, the answers are committed as the brief's About section, then
// they build the site's first draft.
async function answerQuiz(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const site = (await sitesFor(env.DB, owner)).find((s) => s.name === name);
  if (!site) return text("Not found", 404);
  const quiz = await quizFor(env.DB, name);
  const form = await request.formData();
  const at = quiz.answers.length;
  // Already done, or a second tab answering an old question: just show where things are.
  if (quiz.finished || String(form.get("question")) !== String(at) || at >= QUESTIONS.length) return new Response(null, { status: 303, headers: { location: `/sites/${name}` } });
  const answer = answerFrom(form, MAX_ANSWER);
  if (!answer) return backToSite(name, { kind: "error", text: "Pick an answer, or type your own." });
  const answers = [...quiz.answers, answer];
  if (answers.length < QUESTIONS.length) {
    await saveAnswers(env.DB, name, answers);
    return new Response(null, { status: 303, headers: { location: `/sites/${name}` } });
  }
  if (!(await writeBrief(env.ARTIFACTS, builder.editor(env, name), name, site.title, answers))) {
    // Keep the first answers; the owner sends the last one again.
    await saveAnswers(env.DB, name, quiz.answers);
    return backToSite(name, { kind: "error", text: "heyyy couldn't save your answers just now. Please send the last one again." });
  }
  await saveAnswers(env.DB, name, answers, Date.now());
  // The answers build the first draft (#170): the owner watches the steps tick and lands on a site that says what it's for.
  return startInBackground(env, name, owner.id, FIRST_DRAFT);
}

// The banner for a finished request of this owner's, on this site; nothing for anyone else's.
async function requestFlash(env: Env, owner: Owner, name: string, id: string): Promise<Flash | null> {
  const row = await getRequest(env.DB, id);
  if (!row || row.site_name !== name || row.owner_id !== owner.id) return null;
  const done = result(row);
  return done ? { kind: done.outcome, text: done.message } : null;
}

// Starts one request for an owner's site and opens its waiting page (#130, #162).
async function changeSite(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  if (!(await ownsSite(env.DB, owner, name))) return text("Not found", 404);
  // The request box only shows once the start quiz is done (#169); a stale tab can't skip it.
  if (!(await quizFor(env.DB, name)).finished) return new Response(null, { status: 303, headers: { location: `/sites/${name}` } });
  const asked = answerFrom(await request.formData(), MAX_REQUEST + 1);
  if (!asked) return backToSite(name, { kind: "error", text: "Pick an idea, or type the change you'd like." });
  if (asked.length > MAX_REQUEST) return backToSite(name, { kind: "error", text: `Keep the request to ${MAX_REQUEST} characters or fewer.` });
  return startInBackground(env, name, owner.id, asked);
}

// Starts a request and opens its waiting page. The work runs in the background (#162), so closing the tab
// doesn't stop a change halfway.
async function startInBackground(env: Env, name: string, ownerId: string, asked: string): Promise<Response> {
  const id = await startRequest(env.DB, name, ownerId, asked);
  try {
    await env.REQUESTS.create({ id, params: { id } });
  } catch (error) {
    console.error("Couldn't start request", name, id, error);
    await finishRequest(env.DB, id, "error", "heyyy couldn't start on that. Please try again in a minute.");
  }
  return new Response(null, { status: 303, headers: { location: `/sites/${name}/requests/${id}` } });
}

// Answers one request in the background: the AI changes the files, then the site goes live (#130, #131, #162).
// Called by the Workflow in worker.ts; it records every step and the outcome, and never throws.
export async function runRequest(env: Env, id: string): Promise<void> {
  const row = await getRequest(env.DB, id);
  if (!row || row.outcome) return;
  const name = row.site_name;
  try {
    const result = await makeChange(env.ARTIFACTS, builder.editor(env, name), builder.brain(env), name, row.request, (step) => setStep(env.DB, id, step));
    if (!result.ok) return finishRequest(env.DB, id, result.kind, result.reason);
    console.log("Change committed", name, result.commit, result.files.join(", "));
    // The change is in the repo now, so it's history even if it doesn't go live this time.
    try {
      await recordChange(env.DB, name, row.request, result.summary, result.commit, result.subject);
    } catch (error) {
      console.error("Couldn't record change", name, error);
    }
    if (result.ideas) {
      try {
        await saveIdeas(env.DB, name, result.ideas);
      } catch (error) {
        console.error("Couldn't save ideas", name, error);
      }
    }
    await setStep(env.DB, id, "publishing");
    const live = await publish(env, name);
    await finishRequest(env.DB, id, live ? "done" : "notlive", result.summary);
  } catch (error) {
    console.error("Request crashed", name, id, error);
    await finishRequest(env.DB, id, "error", "heyyy couldn't finish that. Please try again in a minute.");
  }
}

// The waiting page (#162): what's happening now, until the request finishes and the site page shows how it went.
async function waitingPage(request: Request, env: Env, name: string, id: string, json: boolean): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return json ? text("Signed out", 401) : toHome();
  const row = await getRequest(env.DB, id);
  if (!row || row.site_name !== name || row.owner_id !== owner.id) return text("Not found", 404);
  const done = result(row);
  const next = `/sites/${name}?request=${id}`;
  if (json) {
    const label = done ? "Done" : STEP_LABELS[row.step as Exclude<Step, "finished">];
    return Response.json({ finished: !!done, step: row.step, label, next }, { headers: { "cache-control": "no-store" } });
  }
  if (done) return new Response(null, { status: 303, headers: { location: next } });
  return html("Working on it", waitingBody(row, next), 200, { signedIn: true });
}

// Try again, when a saved change didn't go live.
async function republish(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  if (!(await ownsSite(env.DB, owner, name))) return text("Not found", 404);
  const live = await publish(env, name);
  return backToSite(name, live ? { kind: "done", text: "Your site is up to date." } : { kind: "notlive", text: "heyyy still couldn't put it online. Please try again in a few minutes." });
}

// Builds what's committed and makes it the live version (#75, #76). Details go to the logs, not the owner.
async function publish(env: Env, name: string): Promise<boolean> {
  const box = builder.box(env, name);
  let result: BuildResult;
  try {
    result = await buildSite(env.ARTIFACTS, box, name);
    // The container restarting mid-build (a deploy rolling out, say) is a one-off: the build starts fresh, so try once more.
    if (!result.ok && result.log.includes("StaleProcessHandleError")) result = await buildSite(env.ARTIFACTS, box, name);
  } catch (error) {
    console.error("Build crashed", name, error);
    return false;
  }
  if (!result.ok) {
    console.error("Build failed", name, result.reason, result.log);
    return false;
  }
  // Logged, not enforced: a change is checked before it's committed (change.ts, #131).
  try {
    const check = await checkSite(box, name);
    if (!check.ok) console.error("Check failed", name, check.log);
    else console.log("Check", name, `${check.checked}/${check.pages} pages`, check.violations.length ? JSON.stringify(check.violations) : "all pass");
  } catch (error) {
    console.error("Check crashed", name, error);
  }
  try {
    const published = await publishSite(builder.store(env), box, name, result.commit, result.files);
    console.log("Published", name, result.commit, `${published.files} files`, `${result.ms} ms`);
    return true;
  } catch (error) {
    console.error("Publish failed", name, error);
    return false;
  }
}

function emailForm(value = ""): string {
  return `<form method="post" action="/auth/email">
<label for="email">Your email</label>
<input id="email" name="email" type="email" autocomplete="email" required value="${escape(value)}">
<button type="submit">Email me a sign-in link</button>
</form>`;
}

async function emailLink(request: Request, url: URL, env: Env): Promise<Response> {
  const raw = String((await request.formData()).get("email") ?? "");
  const email = normalizeEmail(raw);
  if (!email) {
    return html("Check your email address", `<h1>Check your email address</h1>\n<p>That doesn't look like an email address.</p>\n${emailForm(raw)}`, 400);
  }
  await sendSignInLink(env.DB, env.EMAIL, email, url.origin);
  // The same page whether or not a link went out, so no one can probe for accounts.
  return html(
    "Check your email",
    `<h1>Check your email</h1>
<p>If <strong>${escape(email)}</strong> can sign in, a link is on its way. It works once, for 15 minutes.</p>
<p>Nothing after a minute? Check your spam folder, or <a href="/">try again</a>.</p>`,
  );
}

// The emailed link opens this page instead of signing in straight away:
// email scanners open links before people do, and that would use up a one-time link.
function confirm(url: URL): Response {
  const token = url.searchParams.get("token") ?? "";
  return html(
    "Sign in to heyyy",
    `<h1>Sign in to heyyy</h1>
<form method="post" action="/auth/email/verify">
<input type="hidden" name="token" value="${escape(token)}">
<button type="submit">Sign in</button>
</form>`,
  );
}

async function verify(request: Request, env: Env): Promise<Response> {
  const token = String((await request.formData()).get("token") ?? "");
  const session = token ? await redeemSignInLink(env.DB, token) : null;
  if (!session) {
    return html("Link expired", `<h1>Link expired</h1>\n<p>That sign-in link was already used or is more than 15 minutes old.</p>\n${emailForm()}`, 400);
  }
  return new Response(null, { status: 303, headers: { location: "/", "set-cookie": sessionCookie(session) } });
}

async function signOut(request: Request, env: Env): Promise<Response> {
  await endSession(env.DB, request);
  return new Response(null, { status: 303, headers: { location: "/", "set-cookie": clearSessionCookie } });
}

