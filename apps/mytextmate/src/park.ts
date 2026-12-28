// Mr. Levine's admin park (decided 2026-11-10; Octalysis on himself: Epic Meaning, Ownership, Curiosity, no Black Hat;
// one immersive world since 2026-11-12): a full-screen pixel town under the real sky, with every number inside it,
// growing only from production data, never from his own work. View only. Words may show, only to him (2026-11-18), but
// phone numbers and emails never do. The world is src/parkWorld.ts, its data src/parkData.ts.
// Locked behind Cloudflare Access: the page and its data show only with a valid Access sign-in for this app (checked
// here too, not just at Cloudflare's edge), and answer "not found" until Access is set up (ACCESS_TEAM_DOMAIN and ACCESS_AUD).

import { newToken } from "./core/connect";
import { ICON_LINKS } from "./icons";
import { partner } from "./partner";
import { activeWalkers, countRoom, countVisit, full, live, newWalkers, news } from "./parkData";
import { WORLD_SCRIPT } from "./parkWorld";
import { replyDetail, schoolMap, thread } from "./parkHouses";
import { wordPainting } from "./parkWords";

export interface ParkAccess {
  teamDomain?: string; // e.g. "mytextmate.cloudflareaccess.com"
  aud?: string; // the Access application's audience tag
  local?: boolean; // wrangler dev only (ALLOW_TEST_SEND), so the page can be tried without Access
}

// The /park page and /park/data (its news every 10 seconds, with everything else when asked: ?full=1), or null for any
// other address.
export async function parkPage(request: Request, { db, now, access }: { db: D1Database; now: Date; access: ParkAccess }): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/park" && url.pathname !== "/park/data") return null;
  if (!access.local && !(await accessEmail(request, access))) return new Response("Not found\n", { status: 404 });
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
  if (url.pathname === "/park/data") {
    const params = url.searchParams;
    // Every 3 seconds: what just happened. A room opened: counted. The replay: the last 24 hours.
    const since = params.get("news");
    if (since !== null) return Response.json(await news(db, now, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(since) ? since : null), { headers });
    if (params.get("room")) {
      await countRoom(db, now, params.get("room")!);
      return Response.json({ ok: true }, { headers });
    }
    if (params.get("replay") === "1") return Response.json(await news(db, now, null, 24), { headers });
    // A walker clicked: their anonymous conversation. The Harbor opened: the world's Canvas schools (2026-11-18).
    if (params.get("thread")) return Response.json({ messages: await thread(db, now, params.get("thread")!) }, { headers });
    if (params.get("schools") === "1") return Response.json(await schoolMap(db), { headers });
    // The Bedroom opened: its painting's words (2026-11-20).
    if (params.get("words") === "1") return Response.json(await wordPainting(db, now), { headers });
    // A reply clicked in the Clinic: what the AI read, blanked, and its timing (2026-11-18).
    if (params.get("reply")) return Response.json({ reply: await replyDetail(db, params.get("reply")!) }, { headers });
    // Every 30 seconds the numbers and which walkers are active users, and every 5 minutes everything else.
    return Response.json({ live: await live(db, now), active: await activeWalkers(db, now), fresh: await newWalkers(db, now), full: params.get("full") === "1" ? await full(db, now) : undefined }, { headers });
  }
  await countVisit(db, now);
  const nonce = newToken();
  return new Response(parkHtml({ live: await live(db, now), full: await full(db, now), hour: await news(db, now, null, 6), partner: partner()?.name ?? "Partner" }, nonce), {
    headers: {
      ...headers,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; img-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}

// The signed-in email from Cloudflare Access's token, or null unless the token is genuine, for this app, and current.
export async function accessEmail(request: Request, { teamDomain, aud }: ParkAccess, now = Date.now()): Promise<string | null> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!teamDomain || !aud || !token) return null;
  const [head, body, signature] = token.split(".");
  if (!head || !body || !signature) return null;
  try {
    const header = JSON.parse(text(head)) as { alg?: string; kid?: string };
    if (header.alg !== "RS256") return null;
    const certs = (await (await fetch(`https://${teamDomain}/cdn-cgi/access/certs`)).json()) as { keys: (JsonWebKey & { kid?: string })[] };
    const jwk = certs.keys.find((key) => key.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, bytes(signature), new TextEncoder().encode(`${head}.${body}`)))) return null;
    const claims = JSON.parse(text(body)) as { aud?: string | string[]; exp?: number; nbf?: number; iss?: string; email?: string };
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(aud) || claims.iss !== `https://${teamDomain}`) return null;
    if (!claims.exp || claims.exp * 1000 <= now || (claims.nbf && claims.nbf * 1000 > now)) return null;
    return claims.email ?? null;
  } catch {
    return null;
  }
}

function bytes(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function text(base64url: string): string {
  return new TextDecoder().decode(bytes(base64url));
}

// The page: only the world. The rooms are buttons a keyboard can reach (each draws its outline in the world when
// focused), and a screen reader gets everything the world shows as text; neither is seen otherwise.
export function parkHtml(data: { live: unknown; full: unknown; hour: unknown; partner: string }, nonce: string): string {
  // One structure per astrological house (Mr. Levine, 2026-11-18), in house order.
  const rooms: [string, string][] = [
    // One focus per house (2026-11-18), each titled "Place: Subject" (2026-11-20); the 1st is the office's top floor.
    ["war", "1st house, War Room: Active Users, atop the office"],
    ["greenhouse", "2nd house, Greenhouse: New Users"],
    ["post", "3rd house, Post Office: Texts In and Out"],
    ["maproom", "4th house, Map Room: Origins, where active people are"],
    ["bandstand", "5th house, the gazebo's Wall of Love: Positive Feedback"],
    ["clinic", "6th house, Clinic: Response Times"],
    ["office", "7th house, Office: Active Users"],
    ["shed", "8th house, Mushroom Shed: Potential Users, a mound in 5 win-back layers"],
    ["harbor", "9th house, Harbor: Canvas Schools"],
    ["lighthouse", "10th house, Lighthouse: Climb to 1,000, two cats on its stairs"],
    ["plaza", "11th house, Garden Gate: Referrals (locked until 10 friends join)"],
    ["bedroom", "12th house, the Bedroom: rest"],
    ["town", "Back"],
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${ICON_LINKS}
<meta name="robots" content="noindex">
<title>MyTextMate Park</title>
<style nonce="${nonce}">
  html, body { margin: 0; height: 100%; background: #0b1020; overflow: hidden; }
  canvas { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); image-rendering: pixelated; image-rendering: crisp-edges; display: block; }
  .unseen { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
</style>
</head>
<body>
<main>
  <h1 class="unseen">MyTextMate Park</h1>
  <canvas id="park" width="320" height="180" role="img" aria-label="A pixel town showing MyTextMate's numbers live. The summary below has them as text."></canvas>
  <nav class="unseen" aria-label="Park">
    ${rooms.map(([go, name]) => `<button type="button" data-go="${go}">${name}</button>`).join("\n    ")}
    <button type="button" id="who">Who: everyone</button>
    <button type="button" id="range">Days: 30</button>
    <button type="button" id="walker">Read conversations, most recent first (press again for the next)</button>
    <button type="button" id="schoolnext">Next school on the map</button>
    <button type="button" id="replynext">Next reply in the Clinic</button>
    <button type="button" id="walk">Weekly walk through the rooms</button>
    <button type="button" id="replay">Replay the last 24 hours</button>
    <button type="button" id="pause">Pause animation</button>
    <button type="button" id="sound">Turn sound on</button>
    <button type="button" id="full">Full screen</button>
  </nav>
  <section id="summary" class="unseen" aria-label="Summary"></section>
</main>
<script nonce="${nonce}">
const DATA = ${JSON.stringify(data).replace(/</g, "\\u003c")};
${WORLD_SCRIPT}
</script>
</body>
</html>`;
}
