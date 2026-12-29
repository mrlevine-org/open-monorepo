// classroom's Worker: student records behind www.mrlevine.com/api/ (root ADR 0019, ADR 0004). No pages (ADR 0002).
import { createAuth } from "./auth";
import { checkPlay, readLevels, savePlay } from "./plays";
import { privateCheck } from "./private";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname, origin } = url;
    if (pathname === "/api/health" && (request.method === "GET" || request.method === "HEAD")) {
      return text("ok", 200, request.method);
    }
    // A computer asks before publishing (ADR 0014).
    if (pathname === "/api/private-check" && request.method === "POST") {
      const { status, body } = await privateCheck(request, env.DB);
      return json(body, status);
    }
    if (!pathname.startsWith("/api/auth/") && pathname !== "/api/plays") return text("Not found", 404, request.method);

    // Local runs set BETTER_AUTH_URL: wrangler dev rewrites the host to the route's, www.mrlevine.com.
    const site = env.BETTER_AUTH_URL || origin;
    let auth;
    try {
      auth = createAuth(env, site, request.cf as IncomingRequestCfProperties | undefined);
    } catch (error) {
      console.error("sign-in is not set up:", (error as Error).message);
      return text("Sign-in isn't set up yet.", 503, request.method);
    }

    if (pathname.startsWith("/api/auth/")) {
      const response = await auth.handler(request);
      const headers = new Headers(response.headers);
      headers.set("cache-control", "no-store");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }

    // /api/plays (ADR 0007): GET a player's levels of one game, POST a play.
    if (request.method === "POST" && request.headers.get("origin") !== new URL(site).origin) {
      return json({ error: "Plays are saved only from the site." }, 403);
    }
    const session = await auth.api.getSession({ headers: request.headers });
    if (request.method === "GET") {
      const game = url.searchParams.get("game") ?? "";
      if (!session) return json({ player: null, levels: {} });
      return json({ player: { name: session.user.name }, levels: await readLevels(env.DB, session.user.id, game) });
    }
    if (request.method !== "POST") return text("Not found", 404, request.method);
    if (!session) return json({ error: "Sign in to save a play." }, 401);
    if (Number(request.headers.get("content-length") ?? 0) > 1000) return json({ error: "That play is too big." }, 413);
    const play = checkPlay(await request.json().catch(() => null));
    if (typeof play === "string") return json({ error: play }, 400);
    if (!(await savePlay(env.DB, session.user.id, play))) {
      return json({ error: "That level was just played. Finish a new play first." }, 429);
    }
    return json({ player: { name: session.user.name }, levels: await readLevels(env.DB, session.user.id, play.game) }, 201);
  },
} satisfies ExportedHandler<Env>;

// Records are never cached: not by browsers, not by Cloudflare.
const headers = (type: string) => ({ "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" });

function text(body: string, status: number, method: string): Response {
  return new Response(method === "HEAD" ? null : body, { status, headers: headers("text/plain") });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: headers("application/json") });
}
