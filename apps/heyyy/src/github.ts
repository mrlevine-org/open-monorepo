// Files an issue as Mr. Levine's GitHub App (heyyy ADR 0020, #423). The App's private key signs a short JWT, GitHub trades
// it for an installation token that lasts an hour and only reaches this one repo, and the token files the issue.
// Nothing here is stored: the key lives in a Worker secret, and the token only in memory.

export interface GitHubAppConfig {
  appId: string;
  installationId: string;
  /** The App's private key, PEM: GitHub's "BEGIN RSA PRIVATE KEY" (PKCS#1) or "BEGIN PRIVATE KEY" (PKCS#8). */
  privateKey: string;
  /** "owner/name", the one repo issues go to. */
  repo: string;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** For tests. Defaults to `Date.now`. */
  now?: () => number;
}

export interface NewIssue {
  title: string;
  body: string;
  labels?: string[];
}

export interface FiledIssue {
  number: number;
  url: string;
}

export interface IssueFiler {
  file(issue: NewIssue): Promise<FiledIssue>;
  // Adds one label to an issue: `approved` asks the live workflow to merge its request's change (#374, ADR 0022).
  label(issue: number, name: string): Promise<void>;
  // Adds a comment to an issue: Try again's note for the agent to redo the change with (#377, ADR 0022).
  comment(issue: number, body: string): Promise<void>;
}

/** `retryable` is true when trying again later might work: a network error, a 403 rate limit, a 429 or a 5xx. */
export class GitHubError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = "GitHubError";
    this.retryable = retryable;
  }
}

const API = "https://api.github.com";
const HEADERS = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "heyyy" };
const REFRESH_EARLY_MS = 60_000;

export function createIssueFiler(config: GitHubAppConfig): IssueFiler {
  const doFetch = config.fetch ?? fetch;
  const now = config.now ?? Date.now;
  let key: Promise<CryptoKey> | null = null;
  let token: { value: string; expiresAt: number } | null = null;

  async function installationToken(): Promise<string> {
    if (token && now() < token.expiresAt - REFRESH_EARLY_MS) return token.value;
    key ??= importKey(config.privateKey);
    const jwt = await signJwt(await key, config.appId, now());
    const response = await github("token request", doFetch, `${API}/app/installations/${config.installationId}/access_tokens`, {
      method: "POST",
      headers: { ...HEADERS, Authorization: `Bearer ${jwt}` },
    });
    const { token: value, expires_at } = (await response.json()) as { token: string; expires_at: string };
    token = { value, expiresAt: Date.parse(expires_at) };
    return value;
  }

  return {
    async file(issue) {
      const response = await github("issue", doFetch, `${API}/repos/${config.repo}/issues`, {
        method: "POST",
        headers: { ...HEADERS, Authorization: `Bearer ${await installationToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title: issue.title, body: issue.body, labels: issue.labels ?? [] }),
      });
      const { number, html_url } = (await response.json()) as { number: number; html_url: string };
      return { number, url: html_url };
    },
    async label(issue, name) {
      await github("label", doFetch, `${API}/repos/${config.repo}/issues/${issue}/labels`, {
        method: "POST",
        headers: { ...HEADERS, Authorization: `Bearer ${await installationToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ labels: [name] }),
      });
    },
    async comment(issue, body) {
      await github("comment", doFetch, `${API}/repos/${config.repo}/issues/${issue}/comments`, {
        method: "POST",
        headers: { ...HEADERS, Authorization: `Bearer ${await installationToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
    },
  };
}

async function github(what: string, doFetch: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await doFetch(url, init);
  } catch (error) {
    throw new GitHubError(`GitHub ${what} failed: ${error instanceof Error ? error.message : String(error)}`, true);
  }
  if (response.ok) return response;
  // GitHub's reason, never the request: it holds the owner's words.
  const reason = await response.text();
  const limited = response.status === 429 || (response.status === 403 && /rate limit/i.test(reason));
  throw new GitHubError(`GitHub ${what} failed: ${response.status} ${reason.slice(0, 300)}`, limited || response.status >= 500);
}

// --- Signing in as the App -------------------------------------------------------------------------------------------

const b64url = (bytes: ArrayBuffer | Uint8Array | string): string => {
  const raw = typeof bytes === "string" ? new TextEncoder().encode(bytes) : new Uint8Array(bytes);
  let text = "";
  for (const byte of raw) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** A JWT GitHub accepts for 10 minutes at most; this one lasts 9, and starts a minute early for clock drift. */
export async function signJwt(key: CryptoKey, appId: string, nowMs: number): Promise<string> {
  const iat = Math.floor(nowMs / 1000) - 60;
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iat, exp: iat + 600 - 60, iss: appId }))}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64url(signature)}`;
}

export async function importKey(pem: string): Promise<CryptoKey> {
  const pkcs1 = /BEGIN RSA PRIVATE KEY/.test(pem);
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey("pkcs8", pkcs1 ? pkcs1ToPkcs8(der) : der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

// WebCrypto only reads PKCS#8, and GitHub gives PKCS#1: wrap it (RFC 5208) in the fixed RSA header.
function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const length = (n: number) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 0xff]);
  const algorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octets = [0x04, ...length(pkcs1.length)];
  const inner = [0x02, 0x01, 0x00, ...algorithm, ...octets];
  const body = inner.length + pkcs1.length;
  return Uint8Array.from([0x30, ...length(body), ...inner, ...pkcs1]);
}
