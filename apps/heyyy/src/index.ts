// The placeholder page. Sign-in comes with the GitHub App (issue #9, step 4).
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>heyyy</title>
<style>
  body { font: 1.125rem/1.6 system-ui, sans-serif; color: #1a1a1a; background: #fff; margin: 0; }
  main { max-width: 36rem; margin: 0 auto; padding: 4rem 1rem; }
  h1 { font-size: 2.5rem; margin: 0 0 1rem; }
</style>
</head>
<body>
<main>
  <h1>heyyy</h1>
  <p>Build your website by asking for changes in plain English. Coming soon.</p>
</main>
</body>
</html>
`;

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname !== "/") return new Response("Not found", { status: 404 });
    return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
  },
};
