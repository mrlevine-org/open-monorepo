// Workers AI over its HTTP API, for code that runs outside the Worker (the request Action, ADR 0022). It has the same
// shape as the AI binding, so ai.ts's workersBrain works on either.
import type { Ai } from "./ai.ts";

const TRIES = 6;
const WAIT_MS = 5000;

export function aiApi(accountId: string, token: string, fetcher: typeof fetch = fetch, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Ai {
  return {
    async run(model, input) {
      for (let attempt = 1; ; attempt++) {
        const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(input),
        });
        const body = (await response.json().catch(() => ({}))) as { success?: boolean; result?: unknown; errors?: { code?: number; message?: string }[] };
        if (response.ok && body.success !== false) return body.result;
        // Workers AI limits requests per minute: wait and try again.
        const limited = response.status === 429 || (body.errors ?? []).some((e) => e.code === 3021 || e.code === 3040 || /rate limit/i.test(e.message ?? ""));
        if (!limited || attempt === TRIES) throw new Error(`Workers AI answered ${response.status}: ${(body.errors ?? []).map((e) => `${e.code} ${e.message}`).join("; ") || "no reason"}`);
        await wait(WAIT_MS * attempt);
      }
    },
  };
}
