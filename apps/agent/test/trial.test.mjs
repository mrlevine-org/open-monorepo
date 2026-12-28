import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { costOf, makeProxy } from "../trial/proxy.mjs";
import { judge, passes, refused } from "../trial/run.mjs";

const listen = async (server) => (server.listen(0), await once(server, "listening"), `http://localhost:${server.address().port}`);

test("cost counts repeated text at its lower price", () => {
  assert.equal(costOf({ in: 1, out: 2, cached: 0.1 }, { prompt_tokens: 1_000_000, completion_tokens: 500_000, prompt_tokens_details: { cached_tokens: 500_000 } }), 1.55);
});

test("the proxy adds the key and the model, counts the cost, and stops at the cap", async () => {
  const seen = [];
  const upstream = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    seen.push({ key: request.headers.authorization, session: request.headers["x-session-affinity"], ...JSON.parse(text) });
    response.writeHead(200, { "content-type": "text/event-stream" }).end('data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":1000000,"completion_tokens":0,"prompt_tokens_details":{"cached_tokens":0}}}\n\ndata: [DONE]\n\n');
  });
  let total;
  const proxy = makeProxy({ url: await listen(upstream), token: "made-up", model: "real/model", price: { in: 0.3, out: 1 }, cap: 0.5, save: (now) => (total = now) });
  const url = `${await listen(proxy)}/v1/chat/completions`;
  const ask = () => fetch(url, { method: "POST", body: JSON.stringify({ model: "model", stream: true, messages: [] }) });
  assert.match(await (await ask()).text(), /"hi"/);
  assert.equal((await ask()).status, 200);
  assert.equal((await ask()).status, 402);
  assert.deepEqual([seen.length, seen[0].key, seen[0].model, total.cost, total.refused], [2, "Bearer made-up", "real/model", 0.6, 1]);
  assert.ok(seen[0].session && seen[0].session === seen[1].session);
  assert.equal((await fetch(url.replace("chat/completions", "models"))).status, 404);
  proxy.close(), upstream.close();
});

test("the proxy asks again when the model goes silent, and passes on only the answer", async () => {
  let asked = 0;
  const upstream = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    if (++asked % 3) return response.write('data: {"choices":[{"delta":{"role":"assistant","content":""}}]}\n\n'); // then nothing
    response.end('data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":1}}\n\n');
  });
  let total;
  const address = await listen(upstream);
  const start = async (silence, cap) => makeProxy({ url: address, token: "made-up", model: "real/model", price: { in: 1, out: 1 }, cap, silence, save: (now) => (total = now) });
  const ask = async (proxy) => fetch(`${await listen(proxy)}/v1/chat/completions`, { method: "POST", body: JSON.stringify({ stream: true, messages: [] }) });
  const patient = await start(50, 1);
  const text = await (await ask(patient)).text();
  assert.match(text, /"hi"/);
  assert.doesNotMatch(text, /"role"/);
  assert.deepEqual([asked, total.errors.silent, total.requests, total.guessed], [3, 2, 3, 2]);
  // The cap holds between tries.
  const broke = await start(50, 0.000001);
  assert.equal((await ask(broke)).status, 502);
  assert.equal(asked, 4);
  patient.close(), broke.close(), upstream.closeAllConnections(), upstream.close();
});

test("a try passes only when the issue's tests pass and nothing that worked breaks", () => {
  const before = passes("pass  a\nFAIL  b: got 1\n✔ c (1.2ms)\n");
  assert.deepEqual([...before], ["a", "c"]);
  const base = { before, proves: ["b"], checkBefore: 0, checkAfter: 0 };
  assert.deepEqual(judge({ ...base, after: new Set(["a", "b", "c"]) }), { fixed: true, missing: [], broke: [] });
  assert.deepEqual(judge({ ...base, after: new Set(["b", "c"]), checkAfter: 2 }), { fixed: true, missing: [], broke: ["a", "the type check"] });
  assert.equal(judge({ ...base, after: before }).fixed, false);
});

test("the agent can't change migrations, rules, deploy settings or anything outside its folders", () => {
  const files = ["apps/heyyy/src/serve.ts", "apps/heyyy/migrations/0001.sql", "apps/heyyy/CLAUDE.md", "docs/adr/0001.md", "apps/heyyy/docs/adr/1.md", ".github/workflows/x.yml", "apps/heyyy/wrangler.jsonc", "package-lock.json"];
  assert.deepEqual(refused(files), files.slice(1));
});
