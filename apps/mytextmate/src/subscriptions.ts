// Subscriptions (#1338, ADR 0006): $2 a month or $20 a year, for people who join once they start, with no free trial.
// Everyone here before that is free for good, and so are students whose school pays.
// The Worker secret SUBSCRIPTIONS turns them on, as JSON (see .dev.vars.example). Without it everyone is free and nothing
// here can charge anyone. Paying happens on Stripe's own pages, so no card number ever reaches us, and Stripe tells us
// what changed at /webhooks/stripe. Buying in the phone apps goes through the stores (#1339).

import type { Unpaid } from "./core/connect";
import * as store from "./core/store";

const PAGE = "https://app.mytextmate.com/account/subscription";
const API = "https://api.stripe.com/v1/";
const VERSION = "2024-06-20"; // of Stripe's API, so a change there waits until we choose it
const MAX_AGE_S = 300; // a webhook older than this is refused, so a copied one can't be sent again later
const MAX_BODY = 200_000;

export interface Selling {
  start: string; // the first day, "2027-02-01": who joins from then on pays
  key: string;
  webhookSecret: string;
  monthly: string; // Stripe's price IDs
  yearly: string;
}

export interface Subscription {
  status: "free" | "none" | "active" | "pastDue" | "paused";
  paidBy: string | null; // the school that pays, or null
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

// The schools that pay for their students (see partner.ts): they start with its keyword, or connect its Canvas.
export type Payers = { name: string; keyword: string; domain: string }[];

// Whether they're paid up.
export async function subscriptionOf(db: D1Database, user: store.User, selling: Selling | null, payers: Payers): Promise<Subscription> {
  const is = (status: Subscription["status"], paidBy: string | null = null): Subscription => ({ status, paidBy });
  if (!selling) return is("free");
  const { joined, source, domain, saved } = await store.findSubscription(db, user.id);
  if (saved && saved.status !== "ended") return is(saved.status);
  if (Date.parse(joined) < Date.parse(selling.start)) return is("free");
  const payer = payers.find((school) => domain === school.domain || source === school.keyword);
  if (payer) return is("active", payer.name);
  return is("none");
}

// For the texts: someone new who hasn't paid, and where setup is for them. Null while subscriptions are off (#1368).
export function unpaidFrom(db: D1Database, selling: Selling | null, payers: Payers): Unpaid | null {
  if (!selling) return null;
  return {
    is: async (user) => (await subscriptionOf(db, user, selling, payers)).status === "none",
    isFree: (domain) => payers.some((school) => domain === school.domain),
    url: (token, step) => `https://app.mytextmate.com/start/${token}${step ? `?step=${step}` : ""}`,
  };
}

// The page on Stripe where they subscribe, or null when there's nothing for them to pay.
export async function checkoutPage(db: D1Database, user: store.User, selling: Selling, payers: Payers, plan: "monthly" | "yearly", now: Date): Promise<string | null> {
  const { status } = await subscriptionOf(db, user, selling, payers);
  if (status !== "none") return null;
  const { saved } = await store.findSubscription(db, user.id);
  const asked = {
    mode: "subscription",
    "line_items[0][price]": selling[plan],
    "line_items[0][quantity]": "1",
    "subscription_data[metadata][mytextmateUser]": user.id,
    ...(saved?.customerId && { customer: saved.customerId }),
    success_url: PAGE,
    cancel_url: PAGE,
  };
  // Asking twice in a day opens the same page, which can only be paid once, so two taps never make two subscriptions.
  const once = [user.id, plan, saved?.subscriptionId ?? "first", now.toISOString().slice(0, 10)].join(":");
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
  if (kept && type === "checkout.session.completed") await store.countSetup(db, store.PAID_STEP, now);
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
    case "trialing": // a gift given in Stripe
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
