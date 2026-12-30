// Subscriptions (#1338, ADR 0005): $2 a month or $20 a year after 30 days free, for people who join once they start.
// Everyone here before that is free for good, and so are students whose school pays.
// The Worker secret SUBSCRIPTIONS turns them on, as JSON (see .dev.vars.example). Without it everyone is free and nothing
// here can charge anyone. Paying happens on Stripe's own pages, so no card number ever reaches us, and Stripe tells us
// what changed at /webhooks/stripe. Buying in the phone apps goes through the stores (#1339).

import * as store from "./core/store";
import { localDate } from "./core/schedule";

const DAY = 86_400_000;
const FREE_DAYS = 30;
const PAGE = "https://app.mytextmate.com/account/subscription";
const API = "https://api.stripe.com/v1/";
const VERSION = "2024-06-20"; // of Stripe's API, so a change there waits until we choose it
const MAX_AGE_S = 300; // a webhook older than this is refused, so a copied one can't be sent again later
const MAX_BODY = 200_000;

export interface Selling {
  start: string; // the first day, "2027-02-01": who joins from then on pays after 30 days
  key: string;
  webhookSecret: string;
  monthly: string; // Stripe's price IDs
  yearly: string;
}

export interface Subscription {
  status: "free" | "trial" | "active" | "pastDue" | "paused" | "ended";
  paidBy: string | null; // the school that pays, or null
  trialEnds: string | null; // the first day that isn't free, in their time zone
}

export function sellingFrom(saved: string | undefined): Selling | null {
  if (!saved) return null;
  try {
    const all = JSON.parse(saved) as Selling;
    const { start, key, webhookSecret, monthly, yearly } = all;
    if (/^\d{4}-\d\d-\d\d$/.test(start) && !Number.isNaN(Date.parse(start)) && [key, webhookSecret, monthly, yearly].every((each) => typeof each === "string" && each)) return all;
  } catch {
    // Said below. The value itself never goes in the logs.
  }
  console.error("SUBSCRIPTIONS isn't readable, so everyone is free: it needs a start, a key, a webhookSecret, a monthly and a yearly, as JSON");
  return null;
}

const live = (saved: store.SavedSubscription | null) => !!saved && saved.status !== "ended";
const freeUntil = (joined: string) => new Date(Date.parse(joined) + FREE_DAYS * DAY);

// Whether they're paid up. `payer` is the school that pays for its students.
export async function subscriptionOf(db: D1Database, user: store.User, selling: Selling | null, payer: { name: string; domain: string } | null, now: Date): Promise<Subscription> {
  const is = (status: Subscription["status"], more: Partial<Subscription> = {}): Subscription => ({ status, paidBy: null, trialEnds: null, ...more });
  if (!selling) return is("free");
  const { joined, domain, saved } = await store.findSubscription(db, user.id);
  if (saved && live(saved)) return is(saved.status);
  if (Date.parse(joined) < Date.parse(selling.start)) return is("free");
  if (payer && domain === payer.domain) return is("active", { paidBy: payer.name });
  const end = freeUntil(joined);
  return now < end ? is("trial", { trialEnds: localDate(end, user.timeZone) }) : is("ended");
}

// The page on Stripe where they subscribe, or null when there's nothing for them to pay.
export async function checkoutPage(db: D1Database, user: store.User, selling: Selling, payer: Parameters<typeof subscriptionOf>[3], plan: "monthly" | "yearly", now: Date): Promise<string | null> {
  const { status } = await subscriptionOf(db, user, selling, payer, now);
  if (status !== "trial" && status !== "ended") return null;
  const { joined, saved } = await store.findSubscription(db, user.id);
  // Subscribing early never costs them free days. Stripe wants a first payment at least 2 days off, or right away.
  const end = freeUntil(joined);
  const later = end.getTime() - now.getTime() > 2 * DAY + 3_600_000 ? String(Math.floor(end.getTime() / 1000)) : "";
  const asked = {
    mode: "subscription",
    "line_items[0][price]": selling[plan],
    "line_items[0][quantity]": "1",
    "subscription_data[metadata][mytextmateUser]": user.id,
    ...(later && { "subscription_data[trial_end]": later }),
    ...(saved?.customerId && { customer: saved.customerId }),
    success_url: PAGE,
    cancel_url: PAGE,
  };
  // Asking twice in a day opens the same page, which can only be paid once, so two taps never make two subscriptions.
  const once = [user.id, plan, saved?.subscriptionId ?? "first", later, now.toISOString().slice(0, 10)].join(":");
  return (await stripe<{ url: string }>(selling, "POST", "checkout/sessions", asked, once)).url;
}

// The page on Stripe where they change their card or plan, or cancel. Null when they don't pay.
export async function managePage(db: D1Database, userId: string, selling: Selling): Promise<string | null> {
  const { saved } = await store.findSubscription(db, userId);
  if (!live(saved) || !saved?.customerId) return null;
  return (await stripe<{ url: string }>(selling, "POST", "billing_portal/sessions", { customer: saved.customerId, return_url: PAGE })).url;
}

// Before an account is deleted, so nobody goes on paying for one that's gone. Throws when Stripe doesn't confirm it.
export async function cancelFor(db: D1Database, userId: string, selling: Selling | null): Promise<void> {
  const { saved } = await store.findSubscription(db, userId);
  if (!live(saved) || !saved?.subscriptionId) return;
  if (!selling) throw new Error("someone who pays is leaving, and SUBSCRIPTIONS is off");
  await cancel(selling, saved.subscriptionId);
}

// STOP cancels too, so nobody pays for texts they turned off (Mr. Levine, 2026-12-30). Run every minute, so when Stripe
// doesn't answer it's tried again.
export async function cancelStopped(db: D1Database, selling: Selling | null, now: Date): Promise<void> {
  if (!selling) return;
  for (const { userId, ...saved } of await store.stoppedPayers(db)) {
    try {
      await cancel(selling, saved.subscriptionId!);
      await store.saveSubscription(db, userId, { ...saved, status: "ended" }, now);
    } catch (error) {
      console.error(`A subscription wasn't canceled after STOP: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

const cancel = (selling: Selling, id: string) =>
  stripe(selling, "DELETE", `subscriptions/${encodeURIComponent(id)}`).catch((error: unknown) => {
    if (!(error instanceof StripeRefused && error.status === 404)) throw error; // 404: already canceled
  });

// What Stripe tells us. It can come twice or out of order, so it's only a nudge: we ask Stripe how things are now.
export async function stripeWebhook(request: Request, db: D1Database, selling: Selling | null, now: Date): Promise<Response | null> {
  if (new URL(request.url).pathname !== "/webhooks/stripe") return null;
  const answer = (status: number) => new Response(null, { status });
  if (request.method !== "POST" || !selling) return answer(404);
  if (Number(request.headers.get("Content-Length")) > MAX_BODY) return answer(413);
  const body = await request.text();
  if (!(await signedByStripe(request.headers.get("Stripe-Signature"), body, selling.webhookSecret, now))) return answer(401);
  const { type, data } = JSON.parse(body) as { type: string; data: { object: { id: string; subscription?: string | null } } };
  const id = type === "checkout.session.completed" ? data.object.subscription : type.startsWith("customer.subscription.") ? data.object.id : null;
  if (!id) return answer(200);
  const found = await stripe<StripeSubscription>(selling, "GET", `subscriptions/${encodeURIComponent(id)}`);
  const userId = found.metadata.mytextmateUser;
  if (!userId) return answer(200); // the old app's, or not ours
  const status = statusOf(found);
  if (status === null) return answer(200);
  const kept = await store.saveSubscription(db, userId, { customerId: found.customer, subscriptionId: found.id, status }, now);
  if (kept || status === "ended") return answer(200);
  // They deleted their account with Stripe's page still open, or paid twice: never charge for that.
  console.error("A subscription with no account, or a second one for the same person, was canceled");
  await cancel(selling, found.id);
  return answer(200);
}

interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  pause_collection: object | null;
  metadata: Record<string, string>;
}

function statusOf({ status, pause_collection: paused }: StripeSubscription): store.SavedSubscription["status"] | null {
  switch (status) {
    case "active":
    case "trialing": // paid up until their free days end
      return paused ? "paused" : "active";
    case "paused":
      return "paused";
    case "past_due":
    case "unpaid":
      return "pastDue";
    case "canceled":
      return "ended";
    default:
      return null; // "incomplete": the first payment never went through, so it never started
  }
}

async function signedByStripe(header: string | null, body: string, secret: string, now: Date): Promise<boolean> {
  const parts = (header ?? "").split(",").map((part) => part.trim().split("="));
  const at = parts.find(([name]) => name === "t")?.[1] ?? "";
  if (!/^\d+$/.test(at) || Math.abs(now.getTime() / 1000 - Number(at)) > MAX_AGE_S) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  for (const [name, hex = ""] of parts) {
    if (name !== "v1" || !/^[0-9a-f]{64}$/.test(hex)) continue;
    const given = Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16));
    if (await crypto.subtle.verify("HMAC", key, given, encoder.encode(`${at}.${body}`))) return true;
  }
  return false;
}

class StripeRefused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function stripe<T>(selling: Selling, method: string, path: string, asked?: Record<string, string>, once?: string): Promise<T> {
  const response = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${selling.key}`, "Stripe-Version": VERSION, ...(once && { "Idempotency-Key": once }) },
    ...(asked && { body: new URLSearchParams(asked) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.ok) return response.json();
  const { error } = (await response.json().catch(() => ({}))) as { error?: { code?: string; type?: string } };
  throw new StripeRefused(response.status, `Stripe ${method} ${path.split("/")[0]}: ${response.status} ${error?.code ?? error?.type ?? ""}`);
}
