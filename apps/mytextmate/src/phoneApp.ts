// What the phone app (#1339) needs from the Worker, on top of what a browser does.

// Where the app's own pages live inside each phone. Its requests come from there, so the browser part inside it asks
// first whether that's allowed. Everything it asks still needs a sign-in, so this lets no one in.
const FROM_APP = ["capacitor://localhost", "https://localhost"]; // iPhone, Android

export async function forPhoneApp(request: Request, answer: () => Promise<Response>): Promise<Response> {
  const origin = request.headers.get("Origin") ?? "";
  if (!FROM_APP.includes(origin) || !new URL(request.url).pathname.startsWith("/api/")) return answer();
  const allowed = { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
  if (request.method === "OPTIONS") {
    const asks = { "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400" };
    return new Response(null, { status: 204, headers: { ...allowed, ...asks } });
  }
  const response = await answer();
  const open = new Response(response.body, response);
  for (const [name, value] of Object.entries(allowed)) open.headers.set(name, value);
  return open;
}

// Apple reads this to open a texted settings link in the app. It's the Apple team and app ID, both public.
export function appleLinks(request: Request): Response | null {
  if (new URL(request.url).pathname !== "/.well-known/apple-app-site-association") return null;
  return Response.json({ applinks: { details: [{ appIDs: ["9U58W265QT.com.mytextmate.mytextmate"], components: [{ "/": "/open/*" }] }] } });
}
