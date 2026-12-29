// Sends one text through Bandwidth, for heyyy now and MyTextMate later (heyyy ADR 0020, #371).
// Bandwidth only accepts the message here; delivery results arrive later by webhook, which is the caller's.

export interface TextingConfig {
  accountId: string;
  clientId: string;
  clientSecret: string;
  applicationId: string;
  /** The number texts come from, in E.164 form: +15551234567. */
  fromNumber: string;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** For tests. Defaults to `Date.now`. */
  now?: () => number;
  /**
   * Where a token is kept so every copy of a Worker shares it. Optional: without one, each copy keeps its own.
   * MyTextMate needs it (a token minted per text caused 429s); a few texts a day don't.
   */
  tokenStore?: TokenStore;
}

export interface TokenStore {
  get(): Promise<{ value: string; expiresAt: number } | null>;
  put(token: { value: string; expiresAt: number }): Promise<void>;
}

export interface Texter {
  /** Sends `text` to one phone number (E.164). Throws a TextError when Bandwidth refuses or can't be reached. */
  send(to: string, text: string): Promise<{ id: string }>;
}

/** `retryable` is true when trying again later might work: a network error, a 429 or a 5xx. */
export class TextError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = "TextError";
    this.retryable = retryable;
  }
}

const TOKEN_URL = "https://api.bandwidth.com/api/v1/oauth2/token";
const MESSAGING_URL = "https://messaging.bandwidth.com/api/v2/users";
const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * 10 segments at most: MyTextMate found no longer text delivered, and AT&T refused one of 11 as too long (2026-11-02).
 * 10 segments hold 1,530 plain characters; 1,500 leaves room for the few that count double.
 */
export const MAX_TEXT_LENGTH = 1500;

// Tokens last an hour and are reused until a minute before they expire, as Bandwidth asks.
const REFRESH_EARLY_MS = 60_000;

export function createTexter(config: TextingConfig): Texter {
  const doFetch = config.fetch ?? fetch;
  const now = config.now ?? Date.now;
  let token: { value: Promise<string>; expiresAt: number } | null = null;

  async function mint(): Promise<string> {
    const stored = await config.tokenStore?.get().catch(() => null);
    if (stored && stored.expiresAt - REFRESH_EARLY_MS > now()) {
      token = { value: Promise.resolve(stored.value), expiresAt: stored.expiresAt - REFRESH_EARLY_MS };
      return stored.value;
    }
    const response = await bandwidth("token request", doFetch, TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    const { access_token, expires_in } = (await response.json()) as { access_token: string; expires_in: number };
    const expiresAt = now() + expires_in * 1000;
    token = { value: Promise.resolve(access_token), expiresAt: expiresAt - REFRESH_EARLY_MS };
    // Saving it is a favor to other copies: failing to never stops a text.
    await config.tokenStore?.put({ value: access_token, expiresAt }).catch(() => {});
    return access_token;
  }

  // Texts that start together in one copy share one token request.
  function getToken(): Promise<string> {
    if (token && now() < token.expiresAt) return token.value;
    const value = mint();
    token = { value, expiresAt: now() + 60_000 };
    value.catch(() => {
      token = null;
    });
    return value;
  }

  return {
    async send(to, text) {
      if (!E164.test(to)) throw new TextError("The number must look like +15551234567", false);
      if (!text.trim()) throw new TextError("The text is empty", false);
      if (text.length > MAX_TEXT_LENGTH) throw new TextError(`The text is ${text.length} characters; the limit is ${MAX_TEXT_LENGTH}`, false);
      const response = await bandwidth("send", doFetch, `${MESSAGING_URL}/${config.accountId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: config.applicationId, from: config.fromNumber, to: [to], text }),
      });
      const { id } = (await response.json()) as { id: string };
      return { id };
    },
  };
}

async function bandwidth(what: string, doFetch: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await doFetch(url, init);
  } catch (error) {
    throw new TextError(`Bandwidth ${what} failed: ${error instanceof Error ? error.message : String(error)}`, true);
  }
  if (response.ok) return response;
  // The body says why Bandwidth refused. Never the request: it holds the number and the text.
  throw new TextError(`Bandwidth ${what} failed: ${response.status} ${await response.text()}`, response.status === 429 || response.status >= 500);
}

export { MOST_A_DAY, whenToSend, dayOf, toSend } from "./limits.ts";
