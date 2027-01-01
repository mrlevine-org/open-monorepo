// Whether a school has turned on MyTextMate's inherited key in Canvas, from one visit to its login link, the way
// scripts/canvas-key-scan.mjs does (#1442). Canvas sends a student whose school has it on to its login page, and one
// whose school has it off back to us. Some schools send everyone to their login page whatever the key, so an "on" only
// counts when a made-up key is refused; those, and ones that don't answer, are "unknown".
import { CANVAS_CLIENT_ID, SCOPES } from "./connect";

export type KeyStatus = "on" | "off" | "unknown";
const MADE_UP_ID = "170000000099999";
const BACK = "https://app.mytextmate.com";

export async function canvasKey(domain: string, get: typeof fetch = fetch): Promise<KeyStatus> {
  try {
    const status = await ask(domain, CANVAS_CLIENT_ID, get);
    return status === "on" && (await ask(domain, MADE_UP_ID, get)) === "on" ? "unknown" : status;
  } catch {
    return "unknown";
  }
}

async function ask(domain: string, clientId: string, get: typeof fetch): Promise<KeyStatus> {
  const url = new URL(`https://${domain}/login/oauth2/auth`);
  url.search = new URLSearchParams({ client_id: clientId, response_type: "code", redirect_uri: BACK, scope: SCOPES }).toString();
  const response = await get(url.toString(), { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  const to = response.headers.get("Location") ?? "";
  if (to.startsWith(BACK)) return "off";
  return response.status === 302 && /\/login\b/.test(to) ? "on" : "unknown";
}
