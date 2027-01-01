import { type DueDigest, queueDueDigests, sendQueuedDigest } from "./core/digest";
import { AiDown, handleIncoming } from "./core/handleIncoming";
import { sweepPendingTexts } from "./core/pending";
import type { IncomingMessage } from "./core/input";
import { sendQueued } from "./core/send";
import { rollPastRepeats, sendDueReminders } from "./core/reminders";
import { markPraise } from "./praise";
import { clearOldWording, deleteDoneEvents, deleteInactiveUsers, deleteOldGuests, deleteOldLinks, deleteOldSendLocks, deleteOldSignIns, deletePastEvents, listPendingTexts, recordDelivery } from "./core/store";
import { toLocal } from "./core/time";
import { bandwidthConfig } from "./integrations/bandwidth/client";
import { canvasConnect, canvasPage } from "./integrations/canvas/connect";
import { queueCanvasNudges } from "./integrations/canvas/nudge";
import { queueInviteThanks } from "./thanks";
import { calendarPull } from "./integrations/calendar/pull";
import { canvasPull } from "./integrations/canvas/pull";
import { isFromBandwidth, parseBandwidthCallbacks, parseBandwidthDeliveries } from "./integrations/bandwidth/input";
import { bandwidthOutput } from "./integrations/bandwidth/output";
import { testOutputs } from "./integrations/test/output";
import { workersAiInterpreter } from "./integrations/workers-ai/interpreter";
import { textOnlyPage } from "./textOnly";
import { ICON_256, ICON_32 } from "./icons";
import { parseSignature, sendDueReports } from "./schoolReport";
import { appleLinks, forPhoneApp } from "./phoneApp";
import { reviewFrom, SESSION_MS, signInApi } from "./signIn";
import { appApi } from "./appApi";
import { collegesApi, deleteOldQuotes, sitesIn, visitorCode } from "./colleges";
import { canvasKey } from "./integrations/canvas/key";
import { payingSchools } from "./partner";
import { newSettingsLink, settingsPage, settingsUrl } from "./settings";
import { cancelStopped, sellingFrom, stripeWebhook, unpaidFrom } from "./subscriptions";
import { invitePage, inviteTexts, joinWord } from "./invite";
import { sendWinbackInvite } from "./winback";
import { type ScoopSecrets, scoopAppSignUps } from "./scoop";
import { parkPage } from "./park";
import { type BillingLogin, saveInvoices } from "./integrations/bandwidth/billing";

// The billing-only Bandwidth login's secrets, set once Mr. Levine makes it (not in the generated types until then).
function billingLogin(env: Env): BillingLogin {
  const secrets = env as unknown as Record<string, string | undefined>;
  return { accountId: env.BANDWIDTH_ACCOUNT_ID, clientId: secrets.BANDWIDTH_BILLING_CLIENT_ID, clientSecret: secrets.BANDWIDTH_BILLING_CLIENT_SECRET };
}

// The scoop's secrets: LEGACY_FIREBASE_KEY is set once Mr. Levine makes the read-only key (not in the generated types).
function scoopSecrets(env: Env): ScoopSecrets {
  const firebaseKey = (env as unknown as Record<string, string | undefined>).LEGACY_FIREBASE_KEY;
  return { firebaseKey, connectionsKey: env.CONNECTIONS_KEY, canvasClientSecret: env.CANVAS_CLIENT_SECRET };
}

const DAY = 86_400_000;
// The DIGESTS queue's max_retries (wrangler.jsonc): a message's attempt after that many retries is its last.
const DIGEST_RETRIES = 3;
// A digest whose pull failed is held and tried again: 3 retries, about 10 minutes (decided 2026-10-30).
const PULL_RETRY_SECONDS = 200;

export default {
  async fetch(request, env, ctx): Promise<Response> {
    // Plain http goes to https (from the first monthly scan, 2026-11-05). In the Worker, not the zone's "Always Use
    // HTTPS", which would also change the Webflow site. Not locally: wrangler dev serves every request as http to beta,
    // and the AI suite's requests would bounce (ALLOW_TEST_SEND is set only in .dev.vars).
    const url = new URL(request.url);
    if (url.protocol === "http:" && url.hostname.endsWith("mytextmate.com") && env.ALLOW_TEST_SEND !== "true") {
      url.protocol = "https:";
      return withSecurityHeaders(Response.redirect(url.toString(), 301));
    }
    return withSecurityHeaders(await forPhoneApp(request, () => route(request, env, ctx)));
  },

  // Runs every minute (see "triggers" in wrangler.jsonc).
  async scheduled(controller, env, ctx) {
    const due = { db: env.DB, outputs: outputsOf(env), now: new Date(controller.scheduledTime) };
    // Digests go through the DIGESTS queue, 100 per call (the most sendBatch takes), so any number can share a minute.
    const queue = async (digests: DueDigest[]) => {
      for (let i = 0; i < digests.length; i += 100) await env.DIGESTS.sendBatch(digests.slice(i, i + 100).map((body) => ({ body })));
    };
    // Past events are deleted (repeats move on) after reminders run, so a reminder due right at its event's time still goes out.
    const jobs = [
      queueDueDigests({ db: env.DB, queue, now: due.now }),
      sendDueReminders({ ...due, unpaid: unpaidOf(env) })
        .then(() => rollPastRepeats(due.db, due.now))
        .then(() => deletePastEvents(due.db, due.now)),
      // The invite and Canvas follow-ups are queued first, so this minute's send takes them: one a minute, not one every 2
      // (2026-11-04). A failed one never holds up the retries of everyone else's texts.
      sendWinbackInvite(due.db, due.now)
        .catch((error) => console.error(`Win-back invite failed: ${error instanceof Error ? error.message : String(error)}`))
        .then(() => queueCanvasNudges(due.db, due.now, unpaidOf(env)))
        .catch((error) => console.error(`Canvas follow-up failed: ${error instanceof Error ? error.message : String(error)}`))
        .then(() => queueInviteThanks(due.db, due.now))
        .catch((error) => console.error(`Invite thank-you failed: ${error instanceof Error ? error.message : String(error)}`))
        // New old-app sign-ups, every 5 minutes (re-engagement slice 2): their welcome goes out in this minute's send.
        .then(() => scoopAppSignUps(due.db, scoopSecrets(env), due.now))
        .catch((error) => console.error(`Scoop failed: ${error instanceof Error ? error.message : String(error)}`))
        .then(() => sendQueued(due)),
      // Texts in not handled yet (the AI was slow or down) are tried again, and the person told once (see pending.ts).
      sweepPendingTexts({ ...due, retry: (ids) => env.TEXTS.sendBatch(ids.map((retry) => ({ body: { retry } }))).then(() => undefined) }).catch((error) =>
        console.error(`Pending texts failed: ${error instanceof Error ? error.message : String(error)}`),
      ),
      cancelStopped(due.db, sellingFrom((env as { SUBSCRIPTIONS?: string }).SUBSCRIPTIONS), due.now).catch((error) =>
        console.error(`Subscriptions of people who texted STOP not read: ${error instanceof Error ? error.message : String(error)}`),
      ),
      // Paying schools' weekly usage reports, Fridays from 6 AM Eastern, and any asked for by hand.
      sendDueReports(due.db, env.EMAIL, parseSignature(env.REPORT_SIGNATURE), due.now).catch((error) =>
        console.error(`School reports failed: ${error instanceof Error ? error.message : String(error)}`),
      ),
      // Bandwidth's invoices for the admin park's cost: asked for once a day when one is missing, read when ready.
      saveInvoices(due.db, billingLogin(env), due.now).catch((error) =>
        console.error(`Bandwidth invoices failed: ${error instanceof Error ? error.message : String(error)}`),
      ),
    ];
    // Every 5 minutes: new feedback marked as praise or not, for the park's gazebo (2026-11-18).
    if (due.now.getUTCMinutes() % 5 === 2) jobs.push(markPraise(due.db, env.AI).then(() => undefined).catch((error) => console.error(`Praise not marked: ${error}`)));
    // Once an hour: wording older than 30 days is cleared, and digest locks older than a week and links expired over a
    // day ago are deleted.
    if (due.now.getUTCMinutes() === 0) {
      jobs.push(clearOldWording(due.db, new Date(due.now.getTime() - 30 * DAY)));
      jobs.push(deleteOldSendLocks(due.db, new Date(due.now.getTime() - 7 * DAY).toISOString().slice(0, 10)));
      jobs.push(deleteOldLinks(due.db, new Date(due.now.getTime() - 30 * DAY)));
      jobs.push(deleteOldQuotes(due.db, due.now));
      jobs.push(deleteOldGuests(due.db, new Date(due.now.getTime() - DAY)));
      jobs.push(deleteOldSignIns(due.db, due.now, new Date(due.now.getTime() - SESSION_MS)));
      // Once a day, at 8:00 UTC (3 or 4 AM Eastern, before any list): what was checked off in the app and accounts unused
      // for 2 years are deleted.
      if (due.now.getUTCHours() === 8) {
        jobs.push(deleteDoneEvents(due.db));
        jobs.push(
          deleteInactiveUsers(due.db, new Date(due.now.getTime() - 730 * DAY)).then((count) => {
            if (count) console.log(`Deleted ${count} accounts unused for 2 years`);
          }),
        );
      }
    }
    ctx.waitUntil(Promise.all(jobs));
  },

  // The TEXTS queue hands over texts in, each handled at once, side by side, with the queue's 15 minutes instead of
  // the 30 seconds after a response (2026-11-13). The queue itself never retries: a text not handled stays pending,
  // and the every-minute job hands it back here as a retry (see pending.ts).
  // The DIGESTS queue hands over batches of due digests (see "queues" in wrangler.jsonc). One at a time, so a batch
  // never presses Bandwidth harder than one send after another. A digest that throws is retried by the queue.
  async queue(batch, env) {
    if (batch.queue === TEXTS_QUEUE) {
      await Promise.all(
        batch.messages.map(async (message) => {
          const queued = message.body as QueuedText;
          if ("retry" in queued) await retryText(queued.retry, env);
          else await handleText({ ...queued.text, receivedAt: queued.text.receivedAt ? new Date(queued.text.receivedAt) : undefined }, env);
          message.ack();
        }),
      );
      return;
    }
    const outputs = outputsOf(env);
    const unpaid = unpaidOf(env);
    for (const message of batch.messages as Message<DueDigest>[]) {
      try {
        const lastTry = message.attempts > DIGEST_RETRIES;
        const result = await sendQueuedDigest({ db: env.DB, outputs, digest: message.body, now: new Date(), pulls: pullsOf(env), unpaid, lastTry });
        if (result === "retry") message.retry({ delaySeconds: PULL_RETRY_SECONDS });
        else message.ack();
      } catch (error) {
        console.error(`Digest for ${message.body.userId} failed, retrying: ${error instanceof Error ? error.message : String(error)}`);
        message.retry();
      }
    }
  },
} satisfies ExportedHandler<Env, DueDigest | QueuedText>;

const TEXTS_QUEUE = "mytextmate-texts";
// A text in, as the TEXTS queue carries it: new from the input, or the ID of a pending one to try again.
type QueuedText = { text: IncomingMessage } | { retry: string };

// A text in, handled: the AI, any changes, and the reply. Never throws: a text not handled stays pending.
async function handleText(message: IncomingMessage, env: Env, retry?: { textId: string; at: Date; isNew: boolean }): Promise<void> {
  const output = outputsOf(env)[message.input as "Bandwidth"];
  try {
    await handleIncoming(message, {
      db: env.DB,
      interpreter: workersAiInterpreter(env.AI),
      output,
      connects: [canvasConnect],
      pulls: pullsOf(env),
      settingsUrl,
      invite: (userId) => inviteTexts(env.DB, userId),
      joinWord: (code) => joinWord(env.DB, code),
      unpaid: unpaidOf(env),
      retry,
    });
  } catch (error) {
    console.error(`Text in not handled${retry ? " again" : ""}, staying pending${error instanceof AiDown ? " (the AI didn't answer)" : ""}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// A pending text, tried again, unless it was handled meanwhile.
async function retryText(textId: string, env: Env): Promise<void> {
  const [text] = await listPendingTexts(env.DB, textId);
  if (!text || text.applying) return;
  await handleText({ input: text.input, from: text.address, body: text.body }, env, { textId, at: text.createdAt, isNew: text.isNew });
}

// Who hasn't paid, once subscriptions are on. Null while everyone is free.
function unpaidOf(env: Env) {
  return unpaidFrom(env.DB, sellingFrom((env as { SUBSCRIPTIONS?: string }).SUBSCRIPTIONS), payingSchools());
}

// Inputs that bring a user's events up to date before each digest.
function pullsOf(env: Env) {
  return [canvasPull({ clientSecret: env.CANVAS_CLIENT_SECRET, connectionsKey: env.CONNECTIONS_KEY }, outputsOf(env)), calendarPull(env.CONNECTIONS_KEY, outputsOf(env))];
}

// Every output the Worker can send through, by name. The test outputs exist only in local runs.
function outputsOf(env: Env) {
  return { Bandwidth: bandwidthOutput(bandwidthConfig(env)), ...(env.ALLOW_TEST_SEND === "true" && testOutputs) };
}

// Every web request: incoming texts, the website, and the app's pages.
async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const interpreter = workersAiInterpreter(env.AI);

  // Incoming texts, forwarded by the Lazy Texts Firebase function while the number is shared.
  // Only requests with the callback login get in, or anyone could make us text any number.
  if (url.pathname === "/bandwidth/inbound" && request.method === "POST") {
    const config = bandwidthConfig(env);
    if (!(await isFromBandwidth(request, config))) {
      // Bandwidth sends each callback without a login first, and only retries with it after a 401 with this challenge.
      console.warn("Refused /bandwidth/inbound: wrong or missing login");
      return new Response("Unauthorized\n", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="mytextmate"' },
      });
    }
    const payload = await request.json();
    const messages = parseBandwidthCallbacks(payload);
    const deliveries = parseBandwidthDeliveries(payload);

    // Texts go on the TEXTS queue, where a slow AI is never cut off (see queue below), and Bandwidth hears OK only
    // once they're safely on it. Should the queue refuse, they're handled after responding, as before.
    if (messages.length) {
      await env.TEXTS.sendBatch(messages.map((text) => ({ body: { text } }))).catch((error) => {
        console.error(`Texts queue refused, handling directly: ${error instanceof Error ? error.message : String(error)}`);
        ctx.waitUntil(Promise.all(messages.map((message) => handleText(message, env))));
      });
    }
    ctx.waitUntil(Promise.all(deliveries.map((report) => recordDelivery(env.DB, report))));
    return new Response("OK\n");
  }

  // Local-only test routes. ALLOW_TEST_SEND is set only in .dev.vars, never in production.
  if (env.ALLOW_TEST_SEND === "true") {
    // Sends one text to TEST_TO_NUMBER.
    if (url.pathname === "/test-send") {
      const { id } = await bandwidthOutput(bandwidthConfig(env)).send(
        env.TEST_TO_NUMBER,
        "Hi from MyTextMate. Bandwidth is connected.",
      );
      return new Response(`Sent. Check your phone. Message ID: ${id}\n`);
    }

    // Shows what the AI makes of a text, without saving or sending anything. e.g. /test-interpret?text=dentist+tues+3pm
    // Uses six sample events (IDs "dentist", "essay", "soccer", the daily habit "meds", "coffee", whose title holds a
    // person's name, and the to-do "hotel", reflect 2026-11-17) so updates and deletes can be tried too.
    // tests/ai/cases.ts depends on these exact events. With events=later, it uses instead what a second look sends: Canvas
    // items past 30 days, each with its class code and name (#590).
    if (url.pathname === "/test-interpret") {
      const localNow = toLocal(new Date(), "America/New_York");
      const inDays = (days: number, time: string) =>
        `${new Date(localNow.getTime() + days * 86_400_000).toISOString().slice(0, 10)}T${time}`;
      const previousText = url.searchParams.get("previousText");
      const { actions, chitChat, howTo, alreadySaved, passed } = await interpreter.interpret(url.searchParams.get("text") ?? "", {
        localNow,
        previous: previousText ? { text: previousText, reply: url.searchParams.get("previousReply") ?? "" } : undefined,
        lastSent: url.searchParams.get("lastSent") ?? undefined,
        // With events=takeback, one thing added 3 times and another beside it, as a reply that added all 4 left them (#748).
        events: url.searchParams.get("events") === "takeback" ? [
          { id: "cake1", title: "Pick up cake", localDateTime: inDays(3, "09:00"), done: false },
          { id: "cake2", title: "Pick up cake", localDateTime: inDays(8, "23:59"), done: false, allDay: true },
          { id: "cake3", title: "Pick up cake", localDateTime: inDays(10, "23:59"), done: false, allDay: true },
          { id: "party", title: "Party", localDateTime: inDays(12, "23:59"), done: false, allDay: true },
        ] : url.searchParams.get("events") === "later" ? [
          { id: "final", title: "Final Exam (BSC1010, General Biology I)", localDateTime: inDays(60, "10:00"), done: false },
          { id: "paper", title: "Research Paper (ENC1102, Composition II)", localDateTime: inDays(45, "23:59"), done: false },
          { id: "quiz", title: "Quiz 9 (MAC1105, College Algebra)", localDateTime: inDays(40, "23:59"), done: false },
        ] : [
          { id: "dentist", title: "Dentist", localDateTime: inDays(2, "15:00"), done: false },
          { id: "essay", title: "Essay", localDateTime: inDays(5, "09:00"), done: false },
          { id: "soccer", title: "Soccer Practice", localDateTime: inDays(6, "17:30"), done: false },
          { id: "meds", title: "Meds", localDateTime: inDays(0, "23:59"), done: false, repeat: "daily" },
          { id: "coffee", title: "Coffee with Jon", localDateTime: inDays(9, "10:00"), done: false },
          { id: "hotel", title: "Book hotel in Tampa", localDateTime: null, done: false },
          // A weekly repeat, 4 days out, so one time can be skipped (Mr. Levine, 2026-11-23).
          { id: "choir", title: "Choir", localDateTime: inDays(4, "19:00"), done: false, repeat: `weekly:${new Date(localNow.getTime() + 4 * 86_400_000).getUTCDay()}` },
        ],
      });
      // Chit-chat shows as "chit-chat", since it gets no reply where an empty list gets "Sorry, I didn't get that".
      // A text that repeats saved events shows them too: { actions, alreadySaved }.
      // A question about using MyTextMate shows as "how-to". Dates left off because they passed show too: { actions, passed }.
      if (chitChat || howTo) return Response.json(chitChat ? "chit-chat" : "how-to");
      return Response.json(alreadySaved || passed ? { actions, ...(alreadySaved && { alreadySaved }), ...(passed && { passed }) } : actions);
    }
  }

  // The website, copied from Webflow into public/ (website slices, 2026-11-05): www.mytextmate.com
  // (next.mytextmate.com, where it was built, was removed in #318). The root redirects to www in a Cloudflare Redirect Rule, path kept.
  if (url.hostname === "www.mytextmate.com") {
    // An invite link, mytextmate.com/i/<code> (referral slice 1), in the site's own design.
    const invite = await invitePage(request, {
      db: env.DB,
      now: new Date(),
      number: env.BANDWIDTH_FROM_NUMBER,
      template: async () => (await env.ASSETS.fetch(new Request(new URL("/legal/ai", url)))).text(),
    });
    if (invite) return sitePage(invite);
    // The app's files sit beside the website's, but it opens only at its own address.
    if (/^\/app(\/|$)/.test(url.pathname)) return Response.redirect("https://app.mytextmate.com/home", 302);
    // A college signing itself up (see colleges.ts). Until COLLEGES_OPEN is "true", the pages aren't there.
    const open = (env as { COLLEGES_OPEN?: string }).COLLEGES_OPEN === "true";
    if (!open && /^\/(colleges|legal\/college-agreement)(\.html)?\/?$/.test(url.pathname)) return sitePage(await env.ASSETS.fetch(new Request(new URL("/colleges/none", url))));
    if (open && url.pathname.startsWith("/api/quote")) {
      const visitor = request.headers.get("CF-Connecting-IP") ?? "none", now = new Date();
      const allow = async () => (await env.COLLEGE_LIMIT.limit({ key: visitor })).success;
      const sitesOf = async (name: string) => sitesIn(await (await env.ASSETS.fetch(new Request(new URL("/site/data/college-sites.json", url)))).json(), name);
      const college = await collegesApi(request, { db: env.DB, email: env.EMAIL, now, allow, from: await visitorCode(visitor, env.CONNECTIONS_KEY, now), keyOf: canvasKey, sitesOf, later: (work) => ctx.waitUntil(work) });
      if (college) return college;
    }
    return sitePage(await withRanges(request, await env.ASSETS.fetch(request)));
  }

  // app.mytextmate.com, MyTextMate's web home since legacy retired (2026-11-12): the Canvas pages and the Canvas login's
  // return address, the settings pages and the park. beta, their home until then, answers the same, so links texted
  // before still work. After the test routes, since wrangler dev sends every local request as a visit to beta.
  if (url.hostname === "app.mytextmate.com" || url.hostname === "beta.mytextmate.com") {
    if (url.pathname === "/text-only") return textOnlyPage(env.BANDWIDTH_FROM_NUMBER);
    // The website's icon, for every page here (see icons.ts); /favicon.ico for browsers that ask for it anyway.
    if (url.pathname === ICON_32 || url.pathname === ICON_256) return env.ASSETS.fetch(request);
    if (url.pathname === "/favicon.ico") return env.ASSETS.fetch(new Request(new URL(ICON_32, url)));
    // Mr. Levine's admin park, locked behind Cloudflare Access (see park.ts).
    const park = await parkPage(request, {
      db: env.DB,
      now: new Date(),
      access: { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD, local: env.ALLOW_TEST_SEND === "true" },
    });
    if (park) return park;
    const selling = sellingFrom((env as { SUBSCRIPTIONS?: string }).SUBSCRIPTIONS);
    const fromStripe = await stripeWebhook(request, env.DB, selling, new Date());
    if (fromStripe) return fromStripe;
    const links = appleLinks(request);
    if (links) return links;
    // The app's sign-in (see signIn.ts).
    const allow = async () => (await env.SIGN_IN_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") ?? "none" })).success;
    const signIn = await signInApi(request, { db: env.DB, output: outputsOf(env).Bandwidth, now: new Date(), allow, unpaid: unpaidOf(env), review: reviewFrom((env as { STORE_REVIEW?: string }).STORE_REVIEW) });
    if (signIn) return signIn;
    const app = await appApi(request, { db: env.DB, now: new Date(), pull: pullsOf(env)[0], connectionsKey: env.CONNECTIONS_KEY, selling, payers: payingSchools(), allow });
    if (app) return app;
    // The Canvas link's preview card (see canvas/connect.ts), from the website's files.
    if (url.pathname === "/site/img/og-canvas.png") return env.ASSETS.fetch(request);
    const appPage = await openApp(request, env);
    if (appPage) return appPage;
    const settings = await settingsPage(request, { db: env.DB, now: new Date(), pull: pullsOf(env)[0] });
    if (settings) return settings;
    const page = await canvasPage(request, {
      db: env.DB,
      now: new Date(),
      clientSecret: env.CANVAS_CLIENT_SECRET,
      connectionsKey: env.CONNECTIONS_KEY,
      outputs: outputsOf(env),
      pull: pullsOf(env)[0],
      settingsLink: (userId) => newSettingsLink(env.DB, userId),
      unpaid: unpaidOf(env),
    });
    if (page) return page;
    // A plain visit to the home page is most likely a student whose Canvas login didn't come back (2026-11-03), so say
    // what happened there.
    if (url.pathname === "/" && !url.search) return textOnlyPage(env.BANDWIDTH_FROM_NUMBER, { connecting: true });
    // Anything else is an address of legacy's web app (gone with the apps), so it leads to texting, as app's move-day
    // redirect did.
    return textOnlyPage(env.BANDWIDTH_FROM_NUMBER);
  }

  return new Response("MyTextMate is running.\n");
}

// The app's screens in a browser (#1337), built from app/ into public/app by scripts/app-pages.mjs. One page draws every
// screen; /open/<token> is the settings link in a text.
async function openApp(request: Request, env: Env): Promise<Response | null> {
  const { pathname, origin } = new URL(request.url);
  const screen = /^\/(start|home|login|account|open)(\/|$)/.test(pathname);
  if (!["GET", "HEAD"].includes(request.method) || (!screen && !/^\/[\w/-]+(\.[\w-]+)*\.(js|css|webp|png|woff2?)$/.test(pathname))) return null;
  const file = await env.ASSETS.fetch(new Request(new URL(screen ? "/app/" : `/app${pathname}`, origin), { method: request.method, headers: request.headers }));
  if (file.status !== 200 && file.status !== 304) return null;
  const page = sitePage(file);
  page.headers.set("X-Robots-Tag", "noindex");
  return page;
}

// Standard security headers on every response (from the first monthly scan, 2026-11-05). A page that sets its own
// Content-Security-Policy or Referrer-Policy (the Canvas pages) keeps it; everything else may load nothing and be framed
// by no one.
const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "X-Permitted-Cross-Domain-Policies": "none",
  "Content-Security-Policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function withSecurityHeaders(response: Response): Response {
  const secured = new Response(response.body, response); // a redirect's headers can't be changed in place
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (!secured.headers.has(name)) secured.headers.set(name, value);
  return secured;
}

// The website's own policy: its scripts, styles, images, fonts and video come only from us. Webflow's pages set inline
// styles, so styles may be inline; scripts may not. The site needs no cross-origin isolation, so it opts out of the
// default's.
const SITE_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
function sitePage(response: Response): Response {
  // Static assets redirect "/about/" and "/about.html" with a 307; Webflow's were 301s, which search engines treat as
  // the page's real address, so they stay 301s.
  const page =
    response.status === 307
      ? new Response(response.body, { status: 301, headers: response.headers })
      : new Response(response.body, response);
  page.headers.set("Content-Security-Policy", SITE_POLICY);
  page.headers.set("Cross-Origin-Embedder-Policy", "unsafe-none");
  return page;
}

// A video is served in pieces when the browser asks for a range: iPhone Safari won't play one otherwise, and skipping
// ahead asks for one. Static assets always answer with the whole file, so the piece is cut here.
async function withRanges(request: Request, response: Response): Promise<Response> {
  if (response.status !== 200 || !response.headers.get("Content-Type")?.startsWith("video/")) return response;
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") ?? "");
  // A HEAD request has no body to cut, so it gets the whole file's headers.
  if (!range || (!range[1] && !range[2]) || request.method !== "GET") {
    const whole = new Response(response.body, response);
    whole.headers.set("Accept-Ranges", "bytes");
    return whole;
  }
  const body = await response.arrayBuffer();
  const size = body.byteLength;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  const piece = new Response(body.slice(start, end + 1), { status: 206, headers: response.headers });
  piece.headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  piece.headers.set("Content-Length", String(end - start + 1));
  piece.headers.set("Accept-Ranges", "bytes");
  return piece;
}
