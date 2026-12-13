import { RetryableSendError } from "../../core/output";

// Shared Bandwidth login, used by both the input and the output.
const TOKEN_URL = "https://api.bandwidth.com/api/v1/oauth2/token";

export interface BandwidthConfig {
  accountId: string;
  clientId: string;
  clientSecret: string;
  applicationId: string;
  fromNumber: string;
  // The login Bandwidth uses on our callback URL (the application's callback username and password).
  callbackUsername: string;
  callbackPassword: string;
  // Where the current token is kept for every Worker copy (the tokens table).
  db: D1Database;
}

export function bandwidthConfig(env: Env): BandwidthConfig {
  return {
    accountId: env.BANDWIDTH_ACCOUNT_ID,
    clientId: env.BANDWIDTH_CLIENT_ID,
    clientSecret: env.BANDWIDTH_CLIENT_SECRET,
    applicationId: env.BANDWIDTH_APPLICATION_ID,
    fromNumber: env.BANDWIDTH_FROM_NUMBER,
    callbackUsername: env.BANDWIDTH_CALLBACK_USERNAME,
    callbackPassword: env.BANDWIDTH_CALLBACK_PASSWORD,
    db: env.DB,
  };
}

// Tokens last one hour and are reused until about a minute before they expire, as Bandwidth asks: minting one per
// request caused the 429s. Worker copies come and go, so the token is kept in the database for all
// of them, and in memory for this copy. Sends that start together in one copy share one request.
const REFRESH_EARLY_MS = 60_000;
const cachedTokens = new Map<string, { value: Promise<string>; expiresAt: number }>();

export function getToken(config: BandwidthConfig): Promise<string> {
  const name = `bandwidth:${config.clientId}`;
  const cached = cachedTokens.get(name);
  if (cached && Date.now() < cached.expiresAt) return cached.value;
  const value = sharedToken(config, name);
  // Until it's known how long it lasts, a pending token is shared for up to a minute. A failed one isn't kept.
  cachedTokens.set(name, { value, expiresAt: Date.now() + 60_000 });
  value.catch(() => cachedTokens.delete(name));
  return value;
}

async function sharedToken(config: BandwidthConfig, name: string): Promise<string> {
  // Database trouble never stops a send: without a stored token, this copy mints one.
  const stored = await config.db
    .prepare("SELECT value, expiresAt FROM tokens WHERE name = ? AND expiresAt > ?")
    .bind(name, Date.now() + REFRESH_EARLY_MS)
    .first<{ value: string; expiresAt: number }>()
    .catch((error) => console.error(`Reading the shared Bandwidth token failed: ${error}`));
  if (stored) {
    cachedTokens.set(name, { value: Promise.resolve(stored.value), expiresAt: stored.expiresAt - REFRESH_EARLY_MS });
    return stored.value;
  }

  const response = await bandwidthFetch("Bandwidth token request", TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  const { access_token, expires_in } = await response.json<{ access_token: string; expires_in: number }>();
  const expiresAt = Date.now() + expires_in * 1000;
  cachedTokens.set(name, { value: Promise.resolve(access_token), expiresAt: expiresAt - REFRESH_EARLY_MS });
  // Two copies may mint at the same moment; the later one wins, and both tokens work.
  await config.db
    .prepare("INSERT INTO tokens (name, value, expiresAt) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value, expiresAt = excluded.expiresAt")
    .bind(name, access_token, expiresAt)
    .run()
    .catch((error) => console.error(`Saving the shared Bandwidth token failed: ${error}`));
  return access_token;
}

// fetch, plus Bandwidth's failures as errors. A network error, 429 or 5xx might work later, so it's retryable.
// The response headers go into the error, so a refusal says who refused and for how long (e.g. Retry-After).
export async function bandwidthFetch(what: string, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw new RetryableSendError(`${what} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.ok) return response;

  const message = `${what} failed: ${response.status} ${await response.text()} headers: ${JSON.stringify(Object.fromEntries(response.headers))}`;
  console.error(message);
  throw response.status === 429 || response.status >= 500 ? new RetryableSendError(message) : new Error(message);
}
