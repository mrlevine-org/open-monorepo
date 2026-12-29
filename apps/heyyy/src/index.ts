// heyyy.website. People sign in with a code from their email (#226, ADR 0017).

import {
  clearSessionCookie,
  endSession,
  normalizeEmail,
  ownerFor,
  clearSignInCookie,
  cookie,
  newBrowserToken,
  redeemSignInCode,
  sendSignInCode,
  SIGN_IN_COOKIE,
  signInCookie,
  sessionCookie,
  type Database,
  type Mailer,
} from "./auth.ts";
import type { Owner } from "./auth.ts";
import type { Sandbox } from "@cloudflare/sandbox";
import { workersBrain, workersQuizBrain, workersSplitBrain, type Ai } from "./ai.ts";
import { MAX_PARTS, splitRequest, type SplitBrain } from "./split.ts";
import { buildSite, type BuildBox, type BuildResult, type SiteRepos } from "./build.ts";
import { checkSite } from "./check.ts";
import { makeChange, MAX_REQUEST, type Brain, type EditBox } from "./change.ts";
import { answerFrom, clickQuiz } from "./click-quiz.ts";
import { changeLine, changesOfRequest, claimUndo, recentChanges, recordChange, releaseUndo } from "./history.ts";
import { FORM_PATH, submitForm } from "./forms.ts";
import { recordMiss } from "./misses.ts";
import { undoChange } from "./undo.ts";
import { createIssueFiler, GitHubError, type IssueFiler } from "./github.ts";
import { createTexter, type Texter } from "texting";
import { capFor, capReached, leftLine, requestsLeft } from "./caps.ts";
import { ideasFor, saveIdeas } from "./ideas.ts";
import { nextUpNext, saveUpNext, upNextFor, withUpNext } from "./up-next.ts";
import { createOwnerSite, MAX_SITES, MAX_TITLE, ownsSite, sitesFor } from "./owner-sites.ts";
import { escape, html, text } from "./page.ts";
import { publishSite, type SiteStore } from "./publish.ts";
import { emailOwner, hasLeft } from "./notify.ts";
import { approveRequest, declineReview, finishReview, holdForReview, okReview, requestForReview, type RequestRow, undoOk, undoReview, GET_HELP, helpRequest, undoHelp, retryRequest, TRY_AGAIN, undoRetry, filedByIssue, filedRequest, filedState, finishRequest, getRequest, partLabel, type Progress, reportProgress, result, runningRequest, setPart, setStep, startRequest, STEP_LABELS, type Step, wordsFor } from "./requests.ts";
import { backToSite, busyBlock, clearFlash, filedBody, ISSUES_URL, readFlash, REPO, sitePage, sitePicker, waitingBody, type Flash } from "./site-page.ts";
import { aboutSection, clearNewSite, contextFor, FIRST_DRAFT, MAX_ANSWER, newSiteFor, optionsFor, saveAnswers, saveNewSiteAnswers, saveNewSiteOptions, START_QUESTIONS, type QuizBrain } from "./quiz.ts";
import { r2Store } from "./r2-store.ts";
import { deletePhotos, MAX_PHOTOS, type Photo, PHOTO_FILE, photoFiles, photosFrom, photosPrefix, type Placement, placementOk, placementsOf, type PhotoStore, r2Photos, savePhotos, savePlacements } from "./photos.ts";
import { DECLINED_MESSAGE, newReviewToken, REVIEW_HEADERS, reviewBody, reviewHash, reviewText } from "./photo-review.ts";
import { isThemePath, themeResponse } from "./theme.ts";
import { checkPhotos, checksOf, type Guard, heldNote, isClear, saveChecks, visionGuard } from "./photo-guard.ts";
import { keptFiles } from "./kept-files.ts";
import { isPreviewHost, isReserved, redirectFor, serveSite, siteName, type SiteFiles } from "./serve.ts";
import type { Artifacts } from "./sites.ts";

// The build container and the store for built sites. worker.ts plugs in the real Sandbox; tests plug in fakes.
export const builder: { box(env: Env, name: string): BuildBox; editor(env: Env, name: string): EditBox; brain(env: Env): Brain; quizBrain(env: Env): QuizBrain; splitBrain(env: Env): SplitBrain; store(env: Env): SiteStore; files(env: Env): SiteFiles; photos(env: Env): PhotoStore; guard(env: Env): Guard } = {
  box: () => {
    throw new Error("No build container here: the Sandbox only runs on Workers.");
  },
  editor: () => {
    throw new Error("No build container here: the Sandbox only runs on Workers.");
  },
  brain: (env) => workersBrain(env.AI),
  quizBrain: (env) => workersQuizBrain(env.AI),
  splitBrain: (env) => workersSplitBrain(env.AI),
  store: (env) => r2Store(env.SITES),
  files: (env) => r2Store(env.SITES),
  photos: (env) => r2Photos(env.SITES),
  // Checks each photo an owner sends for a face or a name before it can go live (#633).
  guard: (env) => visionGuard(env.AI),
};

export interface Env {
  AI: Ai;
  ARTIFACTS: Artifacts & SiteRepos;
  DB: Database;
  // Keys the sign-in code hashes (#280). A Worker secret, never in the repo.
  SIGN_IN_KEY: string;
  EMAIL: Mailer;
  SANDBOX: DurableObjectNamespace<Sandbox>;
  SITES: R2Bucket;
  // The GitHub App that files each request as an issue (#372, ADR 0020). Worker secrets, never in the repo; until all
  // three are set, requests still go through the old flow.
  GITHUB_APP_ID?: string;
  GITHUB_INSTALLATION_ID?: string;
  GITHUB_APP_KEY?: string;
  // What the request Action sends with its progress reports (#376, ADR 0022); until it's set the reports are refused.
  PROGRESS_TOKEN?: string;
  // Get help texts Mr. Levine (#375, ADR 0022) through the shared Bandwidth package; until all six are set, there is no
  // Get help button. HELP_NUMBER is his phone, in E.164 form.
  BANDWIDTH_ACCOUNT_ID?: string;
  BANDWIDTH_CLIENT_ID?: string;
  BANDWIDTH_CLIENT_SECRET?: string;
  BANDWIDTH_APPLICATION_ID?: string;
  BANDWIDTH_FROM_NUMBER?: string;
  HELP_NUMBER?: string;
  // Runs each request in the background (worker.ts, #162).
  REQUESTS: { create(options: { id: string; params: { id: string } }): Promise<unknown> };
}

// Files requests as issues, once the GitHub App's secrets are set. Tests swap in a fake, like `builder`.
export const issues = {
  filer(env: Env): IssueFiler | null {
    if (!env.GITHUB_APP_ID || !env.GITHUB_INSTALLATION_ID || !env.GITHUB_APP_KEY) return null;
    return createIssueFiler({ appId: env.GITHUB_APP_ID, installationId: env.GITHUB_INSTALLATION_ID, privateKey: env.GITHUB_APP_KEY, repo: REPO });
  },
};

// Texts Mr. Levine, once the Bandwidth secrets are set. Tests swap in a fake, like `issues`.
export const texting = {
  texter(env: Env): { send(text: string): Promise<void> } | null {
    const { BANDWIDTH_ACCOUNT_ID: accountId, BANDWIDTH_CLIENT_ID: clientId, BANDWIDTH_CLIENT_SECRET: clientSecret, BANDWIDTH_APPLICATION_ID: applicationId, BANDWIDTH_FROM_NUMBER: fromNumber, HELP_NUMBER: to } = env;
    if (!accountId || !clientId || !clientSecret || !applicationId || !fromNumber || !to) return null;
    const texter: Texter = createTexter({ accountId, clientId, clientSecret, applicationId, fromNumber });
    return { send: async (text) => void (await texter.send(to, text)) };
  },
};

const SITE_PATH = /^\/sites\/([a-z0-9-]+)$/;
const CHANGE_PATH = /^\/sites\/([a-z0-9-]+)\/change$/;
const PUBLISH_PATH = /^\/sites\/([a-z0-9-]+)\/publish$/;
const UNDO_PATH = /^\/sites\/([a-z0-9-]+)\/changes\/(\d+)\/undo$/;
const PHOTOS_API = /^\/api\/photos\/([0-9]{1,9})(?:\/([^/]+))?$/;
const WORDS_API = /^\/api\/requests\/(\d{1,9})$/;
const PHOTO_PATH = /^\/sites\/([a-z0-9-]+)\/requests\/([0-9a-f-]{36})\/photos\/([^/]+)$/;
const HELP_PATH = /^\/sites\/([a-z0-9-]+)\/requests\/([0-9a-f-]{36})\/help$/;
const AGAIN_PATH = /^\/sites\/([a-z0-9-]+)\/requests\/([0-9a-f-]{36})\/again$/;
const LIVE_PATH = /^\/sites\/([a-z0-9-]+)\/requests\/([0-9a-f-]{36})\/live$/;
const REQUEST_PATH = /^\/sites\/([a-z0-9-]+)\/requests\/([0-9a-f-]{36})(\.json)?$/;

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    // Session cookies are Secure, so every visit moves to https first.
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    const redirect = redirectFor(url);
    if (redirect) return Response.redirect(redirect, 301);
    // <name>.heyyy.website is that owner's site (#77); www goes to heyyy itself.
    const site = siteName(url.hostname);
    if (site && isReserved(site)) return Response.redirect(`https://heyyy.website${url.pathname}${url.search}`, 301);
    // A form on a site posts to its own address (#105, ADR 0019).
    if (site && request.method === "POST" && url.pathname === FORM_PATH) return submitForm(env.DB, env.EMAIL, request, site);
    if (site) {
      const preview = isPreviewHost(url.hostname);
      const files = builder.files(env);
      const cache = typeof caches === "undefined" ? undefined : caches.default;
      if (!preview && cache) {
        const waitUntil = ctx ? (promise: Promise<unknown>) => ctx.waitUntil(promise) : (promise: Promise<unknown>) => void promise.catch(() => {});
        return serveSite(keptFiles(files, cache, waitUntil), site, request, preview);
      }
      return serveSite(files, site, request, preview);
    }
    if (request.method === "POST") {
      const change = CHANGE_PATH.exec(url.pathname);
      if (change) return changeSite(request, env, change[1]);
      const publish = PUBLISH_PATH.exec(url.pathname);
      if (publish) return republish(request, env, publish[1]);
      const live = LIVE_PATH.exec(url.pathname);
      if (live) return makeItLive(request, env, live[1], live[2]);
      const again = AGAIN_PATH.exec(url.pathname);
      if (again) return tryAgain(request, env, again[1], again[2]);
      const help = HELP_PATH.exec(url.pathname);
      if (help) return getHelp(request, env, help[1], help[2]);
      const review = REVIEW_PATH.exec(url.pathname);
      if (review) return reviewAnswer(request, env, review[1]);
      const undo = UNDO_PATH.exec(url.pathname);
      if (undo) return undoSite(request, env, undo[1], Number(undo[2]));
      switch (url.pathname) {
        case "/new":
          return answerNewSite(request, env);
        case "/api/progress":
          return progress(request, env);
        case "/auth/email":
          return emailCode(request, env);
        case "/auth/email/verify":
          return verify(request, env);
        case "/auth/sign-out":
          return signOut(request, env);
        default:
          return notFound();
      }
    }
    if (request.method !== "GET") return notFound(405);
    if (isThemePath(url.pathname)) return themeResponse(url);
    const page = SITE_PATH.exec(url.pathname);
    if (page) return showSite(request, env, page[1], url.searchParams.get("request"));
    const waiting = REQUEST_PATH.exec(url.pathname);
    if (waiting) return waitingPage(request, env, waiting[1], waiting[2], !!waiting[3]);
    const api = PHOTOS_API.exec(url.pathname);
    if (api) return photosForAction(request, env, Number(api[1]), api[2]);
    const words = WORDS_API.exec(url.pathname);
    if (words) return wordsForAction(request, env, Number(words[1]));
    const checking = REVIEW_PATH.exec(url.pathname);
    if (checking) {
      const row = await requestForReview(env.DB, await reviewHash(checking[1]));
      return row ? reviewPage(env, checking[1], row) : used();
    }
    const checkPhoto = REVIEW_PHOTO.exec(url.pathname);
    if (checkPhoto) return reviewPhoto(env, checkPhoto[1], checkPhoto[2]);
    const photo = PHOTO_PATH.exec(url.pathname);
    if (photo) return sentPhoto(request, env, photo[1], photo[2], photo[3]);
    switch (url.pathname) {
      case "/":
        return home(request, env);
      case "/new":
        return newSitePage(request, env);
      // An emailed link from before codes (#226): sign-in starts again from the home page.
      case "/auth/email/verify":
        return toHome();
      default:
        return notFound();
    }
  },
};

const toHome = () => new Response(null, { status: 303, headers: { location: "/" } });

// Whatever the address, the owner lands on a page that says so and leads back (#228). "/" goes on to their
// sites, or to sign in.
function notFound(status = 404): Response {
  return html(
    "Page not found",
    `<h1>We can't find that page</h1>\n<p>It may have moved, or the address may be mistyped.</p>\n<p><a class="button" href="/">Go to heyyy</a></p>`,
    status,
  );
}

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

// Signed in: straight to the one site, a choice of several, or the start quiz for the first (ADRs 0010 and 0016).
async function sitesHome(env: Env, owner: Owner): Promise<Response> {
  const sites = await sitesFor(env.DB, owner);
  if (sites.length === 0) return new Response(null, { status: 303, headers: { location: "/new" } });
  if (sites.length === 1) return new Response(null, { status: 303, headers: { location: `/sites/${sites[0].name}` } });
  const another = sites.length < MAX_SITES ? `<p><a class="button" href="/new">Make another site</a></p>` : "";
  return html("Your sites", `${sitePicker(sites)}\n${another}`, 200, { signedIn: true });
}

// Starting a site (#199, ADR 0016): the three quiz questions, then its name, one per screen. Nobody has to type.
// The AI writes each question's options once; they're kept, so a reload shows the same ones.
async function newSitePage(request: Request, env: Env, message = ""): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const sites = await sitesFor(env.DB, owner);
  if (sites.length >= MAX_SITES) return toHome();
  const started = await newSiteFor(env.DB, owner.id);
  const at = Math.min(started.answers.length, START_QUESTIONS.length - 1);
  let options = started.options;
  if (!options) {
    options = await optionsFor(builder.quizBrain(env), START_QUESTIONS[at], await contextFor(env.DB, owner.id, started.answers.slice(0, at)));
    await saveNewSiteOptions(env.DB, owner.id, options);
  }
  const first = sites.length === 0;
  const alert = message ? `<p role="alert"><strong>${escape(message)}</strong></p>\n` : "";
  const intro = at === 0 ? `<p>${first ? "Four quick questions, and heyyy makes your first draft." : "Four quick questions, and heyyy makes its first draft."} Tap an answer, or type your own.</p>\n` : "";
  const quiz = clickQuiz({
    action: "/new",
    step: `${at + 1} of ${START_QUESTIONS.length}`,
    question: START_QUESTIONS[at].ask,
    options,
    hidden: { question: String(at) },
    otherLabel: "Other",
    otherPlaceholder: at === START_QUESTIONS.length - 1 ? "Type a name" : "Type your own answer",
    maxOther: at === START_QUESTIONS.length - 1 ? MAX_TITLE : MAX_ANSWER,
    multi: START_QUESTIONS[at].multi,
  });
  const back = first ? "" : `\n<p><a href="/">Back to your sites</a></p>`;
  return html(first ? "Welcome to heyyy" : "Make another site", `<h1>${first ? "Hey! Let's make your site." : "Let's make another site."}</h1>\n${alert}${intro}${quiz}${back}`, message ? 400 : 200, { signedIn: true });
}

// One answer. After the name, heyyy makes the site with the brief already in it, then builds the first draft (#170).
async function answerNewSite(request: Request, env: Env): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  if ((await sitesFor(env.DB, owner)).length >= MAX_SITES) return toHome();
  const started = await newSiteFor(env.DB, owner.id);
  const form = await request.formData();
  const at = started.answers.length;
  const toQuiz = new Response(null, { status: 303, headers: { location: "/new" } });
  // A second tab answering an old question: just show where things are.
  if (String(form.get("question")) !== String(at)) return toQuiz;
  const naming = at === START_QUESTIONS.length - 1;
  const answer = answerFrom(form, naming ? MAX_TITLE : MAX_ANSWER, START_QUESTIONS[at].multi);
  if (!answer) return newSitePage(request, env, naming ? "Pick a name, or type your own." : START_QUESTIONS[at].multi ? "Pick at least one, or type your own." : "Pick an answer, or type your own.");
  if (!naming) {
    await saveNewSiteAnswers(env.DB, owner.id, [...started.answers, answer]);
    return toQuiz;
  }
  const result = await createOwnerSite(env.DB, env.ARTIFACTS, owner, answer, Date.now(), aboutSection(started.answers));
  if (!result.ok) return newSitePage(request, env, result.reason);
  const name = result.site.name;
  await saveAnswers(env.DB, name, started.answers, Date.now());
  await clearNewSite(env.DB, owner.id);
  // The owner watches the steps tick and lands on a site that already says what it's for.
  return startInBackground(env, name, owner.id, FIRST_DRAFT);
}

async function showSite(request: Request, env: Env, name: string, requestId: string | null): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const sites = await sitesFor(env.DB, owner);
  const site = sites.find((s) => s.name === name);
  if (!site) return notFound();
  const cookieFlash = readFlash(request);
  const flash = cookieFlash ?? (requestId ? await requestFlash(env, owner, name, requestId) : null);
  const running = await runningRequest(env.DB, name);
  const ask = running ? busyBlock(running) : await requestBlock(env, site, await requestsLeft(env.DB, owner), capFor(owner));
  return html(site.title, sitePage(site, flash, sites.length, await recentChanges(env.DB, name), ask), 200, {
    signedIn: true,
    wide: true,
    headers: cookieFlash ? { "set-cookie": clearFlash(name) } : {},
  });
}

// The request area (#171, ADR 0014): the site's next ideas as a click quiz, and Other
// for any request.
async function requestBlock(env: Env, site: { name: string; title: string }, left: number, cap: number): Promise<string> {
  // At the cap the quiz gives way to when it comes back (#132).
  if (left === 0) return `<h2>That's all for today</h2>\n<p>${escape(capReached(cap))}</p>`;
  return clickQuiz({
    action: `/sites/${site.name}/change`,
    question: `What's next for ${site.title}?`,
    options: withUpNext(await ideasFor(env.DB, site.name), await upNextFor(env.DB, site.name)),
    otherLabel: "Other",
    otherPlaceholder: "Type any change",
    maxOther: MAX_REQUEST,
    photos: issues.filer(env) ? MAX_PHOTOS : undefined,
  }) + `\n<p class="muted">${leftLine(left)}${issues.filer(env) ? " What you type stays private. The change itself is public on GitHub." : ""}</p>`;
}

// The banner for a finished request of this owner's, on this site; nothing for anyone else's.
async function requestFlash(env: Env, owner: Owner, name: string, id: string): Promise<Flash | null> {
  const row = await getRequest(env.DB, id);
  if (!row || row.site_name !== name || row.owner_id !== owner.id) return null;
  const done = result(row);
  if (!done) return null;
  // A change that went in can be undone from its banner (#133, ADR 0013).
  if (done.outcome === "done" || done.outcome === "notlive") return { kind: done.outcome, text: done.message, undo: await changesOfRequest(env.DB, name, id) };
  return { kind: done.outcome, text: done.message };
}

// Starts one request for an owner's site and opens its waiting page (#130, #162).
async function changeSite(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  if (!(await ownsSite(env.DB, owner, name))) return notFound();
  const form = await request.formData();
  const asked = answerFrom(form, MAX_REQUEST + 1);
  if (!asked) return backToSite(name, { kind: "error", text: "Pick an idea, or type the change you'd like." });
  if (asked.length > MAX_REQUEST) return backToSite(name, { kind: "error", text: `Keep the request to ${MAX_REQUEST} characters or fewer.` });
  // One request at a time per site (#227): a second one goes to the running one's waiting page.
  const running = await runningRequest(env.DB, name);
  if (running) return new Response(null, { status: 303, headers: { location: `/sites/${name}/requests/${running.id}` } });
  if ((await requestsLeft(env.DB, owner)) === 0) return backToSite(name, { kind: "error", text: capReached(capFor(owner)) });
  // With the GitHub App set up, the request is filed as a public issue (#372, ADR 0020), with the owner's words as asked.
  const filer = issues.filer(env);
  if (filer) {
    const sent = await photosFrom(form);
    if ("error" in sent) return backToSite(name, { kind: "error", text: sent.error });
    return fileAsIssue(env, filer, name, owner.id, asked, sent.photos);
  }
  return startInBackground(env, name, owner.id, asked);
}

// Make it live (#374, ADR 0022): the owner approves the change waiting as their preview. heyyy labels its issue
// `approved` with its Issues-only key; the live workflow checks and merges the pull request, then reports back.
async function makeItLive(request: Request, env: Env, name: string, id: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const row = await getRequest(env.DB, id);
  if (!row || row.site_name !== name || row.owner_id !== owner.id || row.issue_number === null) return notFound();
  const back = new Response(null, { status: 303, headers: { location: `/sites/${name}/requests/${id}` } });
  const filer = issues.filer(env);
  if (!filer) return back;
  // A change with photos waits for Mr. Levine's OK first (#637, ADR 0023): he's texted, and nothing goes live yet.
  const photos = row.outcome === "ready" && row.note === null ? (await placementsOf(builder.photos(env), id).catch(() => [])).length : 0;
  if (photos) return askForReview(env, name, row, photos);
  if (!(await approveRequest(env.DB, id))) return back;
  try {
    await filer.label(row.issue_number, "approved");
  } catch (error) {
    console.error("Couldn't approve a request", name, error instanceof GitHubError ? error.message : "unexpected error");
    // Back to waiting for the owner, so they can tap it again.
    await env.DB.prepare("UPDATE requests SET note = NULL WHERE id = ? AND outcome = 'ready'").bind(id).run();
    return backToSite(name, { kind: "error", text: "heyyy couldn't put that live just now. Please try again in a minute." });
  }
  return back;
}

// Holds a change with photos and texts Mr. Levine the link to check them. If heyyy can't text him, the change isn't
// held and doesn't go live: the owner can tap again later.
async function askForReview(env: Env, name: string, row: RequestRow, photos: number): Promise<Response> {
  const back = new Response(null, { status: 303, headers: { location: `/sites/${name}/requests/${row.id}` } });
  const texter = texting.texter(env);
  const oops = (why: string) => backToSite(name, { kind: "error", text: why });
  if (!texter) return oops("heyyy can't ask Mr. Levine to check your photos just now, so your change isn't live. Please try again later.");
  const token = newReviewToken();
  if (!(await holdForReview(env.DB, row.id, await reviewHash(token)))) return back;
  const site = await env.DB.prepare("SELECT title FROM sites WHERE name = ?").bind(name).first<{ title: string }>();
  try {
    await texter.send(reviewText(site?.title ?? name, photos, token));
  } catch (error) {
    console.error("Couldn't text Mr. Levine about photos", error instanceof Error ? error.name : "unexpected error");
    await undoReview(env.DB, row.id);
    return oops("heyyy couldn't ask Mr. Levine to check your photos just now, so your change isn't live. Please try again in a minute.");
  }
  return back;
}

// The private page behind Mr. Levine's text (#637): the photos full size, with OK and Not OK. The link is the only
// key, so it answers once and nothing is shown after.
const REVIEW_PATH = /^\/review\/([A-Za-z0-9_-]{43})$/;
const REVIEW_PHOTO = /^\/review\/([A-Za-z0-9_-]{43})\/photos\/([^/]+)$/;
const used = () => html("Already answered", `<h1>This link is used up</h1>\n<p>The photos were already checked.</p>`, 404, { headers: REVIEW_HEADERS });

async function reviewPage(env: Env, token: string, row: RequestRow, error = ""): Promise<Response> {
  const store = builder.photos(env);
  const checks = await checksOf(store, row.id);
  const placed = (await placementsOf(store, row.id)).filter((p) => isClear(checks[p.file]));
  const site = await env.DB.prepare("SELECT title FROM sites WHERE name = ?").bind(row.site_name).first<{ title: string }>();
  return html("Check the photos", reviewBody(token, site?.title ?? row.site_name, row.request, placed, error), 200, { headers: REVIEW_HEADERS });
}

async function reviewPhoto(env: Env, token: string, file: string): Promise<Response> {
  const row = PHOTO_FILE.test(file) ? await requestForReview(env.DB, await reviewHash(token)) : null;
  if (!row) return text("Not found", 404);
  const store = builder.photos(env);
  const placed = (await placementsOf(store, row.id)).some((p) => p.file === file) && isClear((await checksOf(store, row.id))[file]);
  const photo = placed ? await store.get(`${photosPrefix(row.id)}${file}`) : null;
  if (!photo) return text("Not found", 404);
  return new Response(photo.body, { headers: { "content-type": photo.contentType, ...REVIEW_HEADERS } });
}

// OK approves the change like Make it live does (the live workflow takes over); Not OK ends the request, takes its photos
// away and asks the declined workflow to close its pull request.
async function reviewAnswer(request: Request, env: Env, token: string): Promise<Response> {
  const row = await requestForReview(env.DB, await reviewHash(token));
  const filer = issues.filer(env);
  if (!row || row.issue_number === null) return used();
  const decision = String((await request.formData()).get("decision") ?? "");
  const again = (error: string) => reviewPage(env, token, row, error);
  if (!filer) return again("heyyy can't reach GitHub just now. Please try again in a minute.");
  if (decision === "ok") {
    if (!(await okReview(env.DB, row.id))) return used();
    try {
      await filer.label(row.issue_number, "approved");
    } catch (error) {
      console.error("Couldn't approve a request after its photos were checked", error instanceof GitHubError ? error.message : "unexpected error");
      await undoOk(env.DB, row.id);
      return again("heyyy couldn't put that live just now. Please try again in a minute.");
    }
    await finishReview(env.DB, row.id);
    return html("Put live", `<h1>OK</h1>\n<p>The change is going live.</p>`, 200, { headers: REVIEW_HEADERS });
  }
  if (decision !== "not-ok") return again("Choose OK or Not OK.");
  if (!(await declineReview(env.DB, row.id, DECLINED_MESSAGE))) return used();
  await deletePhotos(builder.photos(env), row.id).catch((error) => console.error("Couldn't delete a declined request's photos", error instanceof Error ? error.message : "unexpected error"));
  // The pull request's preview shows photos that will never be committed: the declined workflow closes it.
  await filer.comment(row.issue_number, "Mr. Levine didn't approve this change's photos, so it won't go live.").catch(() => {});
  await filer.label(row.issue_number, "declined").catch((error) => console.error("Couldn't label a declined request", error instanceof GitHubError ? error.message : "unexpected error"));
  if (hasLeft(row)) await emailOwner(env.DB, env.EMAIL, row, { ready: false, message: DECLINED_MESSAGE });
  return html("Not put live", `<h1>Not OK</h1>\n<p>The photos are deleted, and the owner has been told.</p>`, 200, { headers: REVIEW_HEADERS });
}

// Try again (#377, ADR 0022): the owner says what should be different about the change waiting as their preview.
// heyyy comments their note on the request's issue; the again workflow has the agent redo the change on the same
// pull request. It counts toward the day's cap.
async function tryAgain(request: Request, env: Env, name: string, id: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const row = await getRequest(env.DB, id);
  if (!row || row.site_name !== name || row.owner_id !== owner.id || row.issue_number === null) return notFound();
  const waiting = `/sites/${name}/requests/${id}`;
  const back = new Response(null, { status: 303, headers: { location: waiting } });
  const filer = issues.filer(env);
  if (!filer || row.outcome !== "ready" || row.note !== null) return back;
  const note = String((await request.formData()).get("note") ?? "").replace(/\s+/g, " ").trim();
  const photos = async () => (await photoFiles(builder.photos(env), id).catch(() => [])).map((file) => `${waiting}/photos/${file}`);
  const again = async (error: string) => html("Your change is ready", filedBody(row, `/sites/${name}?request=${id}`, await photos(), error, !!texting.texter(env)), 200, { signedIn: true });
  if (!note) return again("Say what should be different, and heyyy will try again.");
  if (note.length > MAX_REQUEST) return again(`Keep it to ${MAX_REQUEST} characters or fewer.`);
  if ((await requestsLeft(env.DB, owner)) === 0) return again(capReached(capFor(owner)));
  const now = Date.now();
  if (!(await retryRequest(env.DB, id, owner.id, now, note))) return back;
  try {
    await filer.comment(row.issue_number, TRY_AGAIN);
  } catch (error) {
    console.error("Couldn't send a Try again", name, error instanceof GitHubError ? error.message : "unexpected error");
    await undoRetry(env.DB, id, now);
    return again("heyyy couldn't send that just now. Please try again in a minute.");
  }
  return back;
}

// Get help (#375, ADR 0022): the owner says what's wrong with the change waiting as their preview, and Mr. Levine gets one
// text. heyyy keeps the note, and comments on the request's issue and labels it for him; he fixes the pull request with Claude, and
// when its new preview is up the owner is back at Make it live. The text names the site and links to the issue and the
// pull request; it is the only text heyyy sends about requests.
async function getHelp(request: Request, env: Env, name: string, id: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  const row = await getRequest(env.DB, id);
  if (!row || row.site_name !== name || row.owner_id !== owner.id || row.issue_number === null) return notFound();
  const waiting = `/sites/${name}/requests/${id}`;
  const back = new Response(null, { status: 303, headers: { location: waiting } });
  const filer = issues.filer(env);
  const texter = texting.texter(env);
  if (!filer || !texter || row.outcome !== "ready" || row.note !== null) return back;
  const note = String((await request.formData()).get("note") ?? "").replace(/\s+/g, " ").trim();
  const photos = async () => (await photoFiles(builder.photos(env), id).catch(() => [])).map((file) => `${waiting}/photos/${file}`);
  const ask = async (error: string) => html("Your change is ready", filedBody(row, `/sites/${name}?request=${id}`, await photos(), error, true), 200, { signedIn: true });
  if (!note) return ask("Tell Mr. Levine what's wrong, and he'll take a look.");
  if (note.length > MAX_REQUEST) return ask(`Keep it to ${MAX_REQUEST} characters or fewer.`);
  if (!(await helpRequest(env.DB, id, note))) return back;
  try {
    await filer.comment(row.issue_number, GET_HELP);
    await filer.label(row.issue_number, "ready-for-human");
  } catch (error) {
    console.error("Couldn't send a Get help", name, error instanceof GitHubError ? error.message : "unexpected error");
    await undoHelp(env.DB, id);
    return ask("heyyy couldn't send that just now. Please try again in a minute.");
  }
  // The text can fail without losing the help: the issue is labeled for him. Nothing of the text or his number is logged.
  const site = await env.DB.prepare("SELECT title FROM sites WHERE name = ?").bind(name).first<{ title: string }>();
  const pr = row.preview_pr === null ? "" : `\nPull request: ${ISSUES_URL.replace("/issues", "/pull")}/${row.preview_pr}`;
  await texter
    .send(`heyyy needs you: ${site?.title ?? name}\n"${note.slice(0, 200)}${note.length > 200 ? "…" : ""}"\nRequest: ${ISSUES_URL}/${row.issue_number}${pr}`)
    .catch((error) => console.error("Couldn't text Mr. Levine", error instanceof Error ? error.name : "unexpected error"));
  return back;
}

// The request Action's reports (#376): { issue, note } while it works, then { issue, ready: { pr } } or
// { issue, end: { outcome, message } }. Only with the shared token; nothing else here reads a session.
async function progress(request: Request, env: Env): Promise<Response> {
  if (!(await fromAction(request, env))) return text("Not found", 404);
  const body = (await request.json().catch(() => null)) as { issue?: unknown; note?: unknown; ready?: { pr?: unknown; message?: unknown }; end?: { outcome?: unknown; message?: unknown }; photos?: unknown } | null;
  if (!body || !Number.isInteger(body.issue)) return text("Bad report", 400);
  const issue = body.issue as number;
  if (Array.isArray(body.photos)) return placePhotos(env, issue, body.photos);
  let report: Progress;
  if (typeof body.note === "string") report = { note: body.note };
  else if (body.ready && Number.isInteger(body.ready.pr)) report = { ready: { pr: body.ready.pr as number, message: typeof body.ready.message === "string" ? body.ready.message : undefined } };
  else if ((body as { live?: unknown }).live === true) report = { live: true };
  else if ((body as { fixed?: { pr?: unknown } }).fixed && Number.isInteger((body as { fixed: { pr?: unknown } }).fixed.pr)) report = { fixed: { pr: (body as { fixed: { pr: number } }).fixed.pr } };
  else if (body.end && (body.end.outcome === "miss" || body.end.outcome === "error") && typeof body.end.message === "string") report = { end: { outcome: body.end.outcome, message: body.end.message } };
  else return text("Bad report", 400);
  const row = "note" in report ? null : await filedByIssue(env.DB, issue);
  if (!(await reportProgress(env.DB, issue, report))) return text("Not found", 404);
  if (!row) return new Response(null, { status: 204 });
  // Once the change is live, or the request ends, its photos have done their job: they're in git, or they're not wanted.
  if ("live" in report || "end" in report) await deletePhotos(builder.photos(env), row.id).catch((error) => console.error("Couldn't delete a request's photos", error instanceof Error ? error.message : "unexpected error"));
  // An owner who has left the waiting page hears by email (#455): the change is ready, or heyyy couldn't make it.
  if (("ready" in report || "fixed" in report || "end" in report) && hasLeft(row)) {
    await emailOwner(env.DB, env.EMAIL, row, "ready" in report ? { ready: true, message: report.ready.message } : "fixed" in report ? { ready: true } : { ready: false, message: report.end.message });
  }
  return new Response(null, { status: 204 });
}

// Only the request Action holds the progress token.
async function fromAction(request: Request, env: Env): Promise<boolean> {
  const token = env.PROGRESS_TOKEN;
  const given = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
  return !!token && (await sameSecret(given, token));
}

// { issue, photos: [{ photo, path }] }: where the agent put each photo the owner sent (ADR 0023), before the pull
// request opens, so its preview can show them.
async function placePhotos(env: Env, issue: number, given: unknown[]): Promise<Response> {
  const row = await filedByIssue(env.DB, issue);
  if (!row || row.outcome !== null) return text("Not found", 404);
  const store = builder.photos(env);
  const files = await photoFiles(store, row.id);
  const placements: Placement[] = [];
  for (const item of given) {
    const { photo, path, alt } = (item ?? {}) as { photo?: unknown; path?: unknown; alt?: unknown };
    const file = files.find((name) => parseInt(name) === photo);
    if (!file || typeof path !== "string" || !placementOk(file, path)) return text("Bad report", 400);
    placements.push(typeof alt === "string" && alt.trim() ? { file, path, alt: alt.replace(/\s+/g, " ").trim().slice(0, 300) } : { file, path });
  }
  // A try again adds to where earlier tries put photos (#377); it never forgets them.
  const merged = [...(await placementsOf(store, row.id)), ...placements].filter((p, i, all) => all.findIndex((q) => q.file === p.file && q.path === p.path) === i);
  await savePlacements(store, row.id, merged);
  return new Response(null, { status: 204 });
}

// The request Action's way to the owner's words (#1166): they're private, so the public issue doesn't have them. Only with the
// progress token, and only while the Action works on that request.
async function wordsForAction(request: Request, env: Env, issue: number): Promise<Response> {
  if (request.method !== "GET" || !(await fromAction(request, env))) return text("Not found", 404);
  const words = await wordsFor(env.DB, issue);
  return words ? Response.json(words, { headers: { "cache-control": "no-store" } }) : text("Not found", 404);
}

// The request Action's way to a request's photos (ADR 0023), by its issue: the list with where each was placed, or
// one photo. Only with the progress token, and only while the request waits.
async function photosForAction(request: Request, env: Env, issue: number, file: string | undefined): Promise<Response> {
  if (request.method !== "GET" || !(await fromAction(request, env))) return text("Not found", 404);
  const row = await filedByIssue(env.DB, issue);
  if (!row) return text("Not found", 404);
  const store = builder.photos(env);
  // Only photos that passed the check (#633): a held one is neither listed nor sent, so it can never reach git.
  const checks = await checksOf(store, row.id);
  if (file === undefined) {
    const placed = await placementsOf(store, row.id);
    const photos = (await photoFiles(store, row.id)).filter((name) => isClear(checks[name])).map((name) => ({ file: name, paths: placed.filter((p) => p.file === name).map((p) => p.path) }));
    return Response.json({ photos }, { headers: { "cache-control": "no-store" } });
  }
  const photo = PHOTO_FILE.test(file) && isClear(checks[file]) ? await store.get(`${photosPrefix(row.id)}${file}`) : null;
  if (!photo) return text("Not found", 404);
  return new Response(photo.body, { headers: { "content-type": photo.contentType, "cache-control": "no-store" } });
}

// Compares two secrets without stopping at the first different byte, by comparing their hashes.
async function sameSecret(a: string, b: string): Promise<boolean> {
  const hash = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  let different = 0;
  for (let i = 0; i < x.length; i++) different |= x[i] ^ y[i];
  return different === 0;
}

// Files an issue for the site and keeps the owner's words here: the issue is public, so it only says which site asked (#1166). Nothing is saved when GitHub refuses, so a try
// that failed doesn't use up one of the day's requests, and nothing about the request goes in the log.
// Its photos are kept first, privately (ADR 0023), and taken away again if the request can't be sent.
async function fileAsIssue(env: Env, filer: IssueFiler, name: string, ownerId: string, asked: string, photos: Photo[] = []): Promise<Response> {
  const id = crypto.randomUUID();
  const store = builder.photos(env);
  try {
    await savePhotos(store, id, photos);
    // Checked now, before anything can place them (#633). A photo that doesn't pass stays private and out of the change.
    if (photos.length) await saveChecks(store, id, await checkPhotos(builder.guard(env), photos));
    const filed = await filer.file({ title: `[${name}] A request from the owner`, body: "The owner asked heyyy for a change to this site. Their words stay in heyyy; the pull request that closes this shows the change.", labels: ["request", `site:${name}`] });
    await filedRequest(env.DB, name, ownerId, asked, filed.number, Date.now(), id);
    return new Response(null, { status: 303, headers: { location: `/sites/${name}/requests/${id}` } });
  } catch (error) {
    console.error("Couldn't file a request as an issue", name, error instanceof GitHubError ? error.message : "unexpected error");
    if (photos.length) await deletePhotos(store, id).catch(() => {});
    return backToSite(name, { kind: "error", text: "heyyy couldn't send that. Please try again in a minute." });
  }
}

// A photo an owner sent with a request, only for them: it isn't public until their change goes live (ADR 0023).
async function sentPhoto(request: Request, env: Env, name: string, id: string, file: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  const row = owner && PHOTO_FILE.test(file) ? await getRequest(env.DB, id) : null;
  if (!owner || !row || row.site_name !== name || row.owner_id !== owner.id) return notFound();
  const photo = await builder.photos(env).get(`${photosPrefix(id)}${file}`);
  if (!photo) return notFound();
  return new Response(photo.body, { headers: { "content-type": photo.contentType, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" } });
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
    const upNext = await upNextFor(env.DB, name);
    const { parts, later } = await partsOf(env, name, row.request, upNext);
    // What Up next holds once this request's changes are in: without the item the owner tapped, with the extra parts.
    const plannedUpNext = nextUpNext(upNext, upNext.includes(row.request) ? row.request : null, later);
    const done: string[] = [];
    const missed: { part: string; reason: string }[] = [];
    let live = true;
    for (let i = 0; i < parts.length; i++) {
      if (parts.length > 1) await setPart(env.DB, id, parts, i);
      const result = await makeChange(env.ARTIFACTS, builder.editor(env, name), builder.brain(env), name, parts[i], (step) => setStep(env.DB, id, step), {
        asked: row.request,
        ideas: i === parts.length - 1,
        upNext: plannedUpNext,
      });
      if (!result.ok) {
        // A part heyyy can't do is skipped; an error (heyyy itself broke) would hit the next part too, so it stops
        // there (#175).
        missed.push({ part: parts[i], reason: result.reason });
        // A miss is saved for the roadmap (#89); an error is heyyy breaking, not something it can't do, and a first
        // draft is heyyy's own request, not the owner's.
        if (result.kind === "miss" && row.request !== FIRST_DRAFT) {
          try {
            await recordMiss(env.DB, name, id, parts[i], result.reason);
          } catch (error) {
            console.error("Couldn't save miss", name, error);
          }
        }
        if (result.kind === "error" || parts.length === 1) {
          if (!done.length) {
            // A new site's first draft that didn't work still puts the starting site live, so its page has something to show.
            if (row.request === FIRST_DRAFT) await publish(env, name);
            return finishRequest(env.DB, id, result.kind, parts.length === 1 ? result.reason : partsMessage(parts, done, missed, live));
          }
          break;
        }
        continue;
      }
      console.log("Change committed", name, result.commit, result.files.join(", "));
      // The change is in the repo now, so it's history even if it doesn't go live this time.
      try {
        await recordChange(env.DB, name, parts[i], result.summary, result.commit, result.subject, Date.now(), id);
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
      // The brief already has the new Up next; the site page reads it from here.
      try {
        await saveUpNext(env.DB, name, plannedUpNext);
      } catch (error) {
        console.error("Couldn't save Up next", name, error);
      }
      // Each part goes live as it finishes: a win partway through, not one long wait (ADR 0012).
      await setStep(env.DB, id, "publishing");
      live = await publish(env, name);
      done.push(result.summary);
    }
    if (!done.length) return finishRequest(env.DB, id, "miss", partsMessage(parts, done, missed, live));
    await finishRequest(env.DB, id, live ? "done" : "notlive", parts.length === 1 ? done[0] : partsMessage(parts, done, missed, live, later));
  } catch (error) {
    console.error("Request crashed", name, id, error);
    await finishRequest(env.DB, id, "error", "heyyy couldn't finish that. Please try again in a minute.");
  }
}

// What a split request's banner says: how many changes are live, each one, then each part heyyy couldn't do and
// why, and any it never started (#175).
export function partsMessage(parts: string[], done: string[], missed: { part: string; reason: string }[], live: boolean, later: string[] = []): string {
  const state = live ? "live" : "saved";
  const lines = done.length === parts.length ? [`All ${parts.length} changes are ${state}.`] : done.length ? [`${done.length} of ${parts.length} changes are ${state}.`] : [];
  for (const summary of done) lines.push(`- ${summary}`);
  for (const miss of missed) lines.push(`heyyy couldn't do “${miss.part}”: ${miss.reason}`);
  const notStarted = parts.slice(done.length + missed.length);
  if (notStarted.length) lines.push(`heyyy stopped before ${notStarted.map((part) => `“${part}”`).join(" and ")}. Ask again in a minute.`);
  if (later.length) lines.push(`Saved in Up next, first in your list: ${later.map((part) => `“${part}”`).join(", ")}.`);
  return lines.join("\n");
}

// The request's one-thing parts (ADR 0012): at most MAX_PARTS to do now, and `later`, the rest, for Up next (#176).
// A first draft, a tapped idea and a tapped Up next item are one thing already, so they skip the AI.
async function partsOf(env: Env, name: string, request: string, upNext: string[]): Promise<{ parts: string[]; later: string[] }> {
  const one = { parts: [request], later: [] };
  if (request === FIRST_DRAFT || upNext.includes(request)) return one;
  if ((await ideasFor(env.DB, name)).some((idea) => idea.label === request)) return one;
  const parts = await splitRequest(builder.splitBrain(env), request);
  return { parts: parts.slice(0, MAX_PARTS), later: parts.slice(MAX_PARTS) };
}

// The waiting page (#162): what's happening now, until the request finishes and the site page shows how it went.
async function waitingPage(request: Request, env: Env, name: string, id: string, json: boolean): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return json ? text("Signed out", 401) : toHome();
  const row = await getRequest(env.DB, id);
  if (!row || row.site_name !== name || row.owner_id !== owner.id) return json ? text("Not found", 404) : notFound();
  const done = result(row);
  const next = `/sites/${name}?request=${id}`;
  // The page checking in is how heyyy knows the owner is still here (#455).
  if (row.issue_number !== null) await env.DB.prepare("UPDATE requests SET seen_at = ? WHERE id = ?").bind(Date.now(), id).run();
  // A request filed as an issue is answered by an Action: it reports a note while it works, then a preview or why not.
  if (row.issue_number !== null) {
    if (json) return Response.json({ state: filedState(row), note: row.note, next }, { headers: { "cache-control": "no-store" } });
    if (done) return new Response(null, { status: 303, headers: { location: next } });
    // The page still shows if the photos can't be listed just now.
    const files = await photoFiles(builder.photos(env), id).catch(() => []);
    const photos = files.map((file) => `/sites/${name}/requests/${id}/photos/${file}`);
    const checks: Awaited<ReturnType<typeof checksOf>> = files.length ? await checksOf(builder.photos(env), id).catch(() => ({})) : {};
    const held = files.map((file, i) => (isClear(checks[file]) ? "" : heldNote(i + 1, checks[file]))).filter(Boolean);
    return html("Working on it", filedBody(row, next, photos, "", !!texting.texter(env) && !!issues.filer(env), held), 200, { signedIn: true });
  }
  if (json) {
    const label = done ? "Done" : STEP_LABELS[row.step as Exclude<Step, "finished">];
    return Response.json({ finished: !!done, step: row.step, label, part: partLabel(row), next }, { headers: { "cache-control": "no-store" } });
  }
  if (done) return new Response(null, { status: 303, headers: { location: next } });
  const firstDraft = row.request === FIRST_DRAFT;
  return html(firstDraft ? "Making your site" : "Working on it", waitingBody(row, next, firstDraft), 200, { signedIn: true });
}

// Try again, when a saved change didn't go live.
async function republish(request: Request, env: Env, name: string): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  if (!(await ownsSite(env.DB, owner, name))) return notFound();
  const live = await publish(env, name);
  return backToSite(name, live ? { kind: "done", text: "Your site is up to date." } : { kind: "notlive", text: "heyyy still couldn't put it online. Please try again in a few minutes." });
}

// Undoes one change an owner's banner offered (#133): a new commit that reverts it, then the site is rebuilt.
async function undoSite(request: Request, env: Env, name: string, id: number): Promise<Response> {
  const owner = await ownerFor(env.DB, request);
  if (!owner) return toHome();
  if (!(await ownsSite(env.DB, owner, name))) return notFound();
  // A site works on one thing at a time (#227): the Sandbox folder is shared.
  if (await runningRequest(env.DB, name)) return backToSite(name, { kind: "error", text: "heyyy is working on a request for this site. Try the undo again in a minute." });
  const change = await claimUndo(env.DB, name, id);
  if (!change) return backToSite(name, { kind: "error", text: "That change is already undone." });
  const line = changeLine(change);
  let outcome: Awaited<ReturnType<typeof undoChange>>;
  try {
    outcome = await undoChange(env.ARTIFACTS, builder.editor(env, name), name, change.commit_sha, line);
  } catch (error) {
    console.error("Undo crashed", name, id, error);
    outcome = { ok: false, kind: "error" };
  }
  if (!outcome.ok) {
    await releaseUndo(env.DB, id);
    return backToSite(name, {
      kind: "error",
      text:
        outcome.kind === "conflict"
          ? `heyyy can't undo “${line}” by itself, because later changes build on it. Ask for what you want instead.`
          : "heyyy couldn't undo that. Please try again in a minute.",
    });
  }
  const live = await publish(env, name);
  return backToSite(name, live ? { kind: "done", text: `Undid “${line}”.` } : { kind: "notlive", text: `Undid “${line}”, but it isn't live yet.` });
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
<button type="submit">Email me a sign-in code</button>
</form>`;
}

// Where the owner types the code, on the page they asked from (ADR 0017), with a way to get a new one.
function codePage(email: string, said: string, problem = false): string {
  const message = problem ? `<p role="alert" id="code-problem">${escape(said)}</p>\n` : `<p>${said}</p>\n`;
  return `<h1>Check your email</h1>
${message}<form method="post" action="/auth/email/verify">
<input type="hidden" name="email" value="${escape(email)}">
<label for="code">The 6-digit code</label>
<input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{3} ?[0-9]{3}" maxlength="7" required${problem ? ` aria-describedby="code-problem"` : ""}>
<button type="submit">Sign in</button>
</form>
<p>No email after a minute? Check your spam folder.</p>
<form method="post" action="/auth/email">
<input type="hidden" name="email" value="${escape(email)}">
<button type="submit" class="quiet">Send a new code</button>
</form>
<p><a href="/">Use a different email</a></p>`;
}

const SENT = {
  sent: (email: string) => `We emailed a code to <strong>${escape(email)}</strong>. It works once, for 15 minutes.`,
  recent: (email: string) => `We emailed a code to <strong>${escape(email)}</strong> less than a minute ago. It still works, so check your email.`,
  limit: (email: string) => `<strong>${escape(email)}</strong> has asked for a lot of codes this hour. Use the newest one you have, or wait an hour and ask again.`,
};

const CODE_PROBLEMS = {
  format: "A code is 6 digits. Check the email and type it again.",
  wrong: "That code isn't right. Check the email and type it again.",
  expired: "That code has expired or was already used. Send a new one below.",
  locked: "That code had too many wrong tries. Send a new one below.",
  none: "This browser hasn't asked for a code for that email, or the code is over a day old. Send a new one below.",
};

async function emailCode(request: Request, env: Env): Promise<Response> {
  // Every sign-in screen, opened while signed in, goes straight to the owner's sites (#228).
  if (await ownerFor(env.DB, request)) return toHome();
  const raw = String((await request.formData()).get("email") ?? "");
  const email = normalizeEmail(raw);
  if (!email) {
    return html("Check your email address", `<h1>Check your email address</h1>\n<p>That doesn't look like an email address.</p>\n${emailForm(raw)}`, 400);
  }
  // The code belongs to this browser (#280). Only a reply that sent one sets the cookie, so a double-click's second
  // reply can't swap it for a value no code has.
  const browser = cookie(request, SIGN_IN_COOKIE) || newBrowserToken();
  const sent = await sendSignInCode(env.DB, env.EMAIL, env.SIGN_IN_KEY, email, browser);
  return html("Check your email", codePage(email, SENT[sent](email)), 200, sent === "sent" ? { headers: { "set-cookie": signInCookie(browser) } } : {});
}

async function verify(request: Request, env: Env): Promise<Response> {
  if (await ownerFor(env.DB, request)) return toHome();
  const form = await request.formData();
  const email = normalizeEmail(String(form.get("email") ?? ""));
  if (!email) return toHome();
  const result = await redeemSignInCode(env.DB, env.SIGN_IN_KEY, email, cookie(request, SIGN_IN_COOKIE), String(form.get("code") ?? ""));
  if (!result.ok) return html("Check your email", codePage(email, CODE_PROBLEMS[result.reason], true), 400);
  const headers = new Headers({ location: "/" });
  headers.append("set-cookie", sessionCookie(result.session));
  headers.append("set-cookie", clearSignInCookie);
  return new Response(null, { status: 303, headers });
}

async function signOut(request: Request, env: Env): Promise<Response> {
  await endSession(env.DB, request);
  return new Response(null, { status: 303, headers: { location: "/", "set-cookie": clearSessionCookie } });
}

