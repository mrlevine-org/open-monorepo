// classroom's Worker: student records behind www.mrlevine.com/api/ (root ADR 0019, ADR 0004). No pages (ADR 0002).

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/health" && (request.method === "GET" || request.method === "HEAD")) {
      return text("ok", 200, request.method);
    }
    return text("Not found", 404, request.method);
  },
} satisfies ExportedHandler;

function text(body: string, status: number, method: string): Response {
  return new Response(method === "HEAD" ? null : body, {
    status,
    // Records are never cached: not by browsers, not by Cloudflare.
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
