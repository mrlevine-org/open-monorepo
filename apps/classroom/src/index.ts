// classroom's Worker: student records behind www.mrlevine.com/api/ (root ADR 0019, ADR 0004). No pages (ADR 0002).
import { createAuth } from "./auth";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname, origin } = new URL(request.url);
    if (pathname === "/api/health" && (request.method === "GET" || request.method === "HEAD")) {
      return text("ok", 200, request.method);
    }
    if (pathname.startsWith("/api/auth/")) {
      let auth;
      try {
        // Local runs set BETTER_AUTH_URL: wrangler dev rewrites the host to the route's, www.mrlevine.com.
        auth = createAuth(env, env.BETTER_AUTH_URL || origin, request.cf as IncomingRequestCfProperties | undefined);
      } catch (error) {
        console.error("sign-in is not set up:", (error as Error).message);
        return text("Sign-in isn't set up yet.", 503, request.method);
      }
      const response = await auth.handler(request);
      const headers = new Headers(response.headers);
      headers.set("cache-control", "no-store");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    return text("Not found", 404, request.method);
  },
} satisfies ExportedHandler<Env>;

function text(body: string, status: number, method: string): Response {
  return new Response(method === "HEAD" ? null : body, {
    status,
    // Records are never cached: not by browsers, not by Cloudflare.
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
