// The only way out of the box: passes the agent's questions to one model on Workers AI, and holds the key so the box never
// has it. It counts tokens and stops at a spending cap. On a home computer, a local model's address takes its place.
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";

export const costOf = (price, usage) => {
  const cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
  return ((usage.prompt_tokens - cached) * price.in + cached * (price.cached ?? price.in) + usage.completion_tokens * price.out) / 1e6;
};

// Words, thoughts or a tool call. Workers AI can also send empty pieces while it's stuck, so those don't count.
const SPOKE = /"(content|reasoning|reasoning_content|name|arguments)"\s*:\s*"[^"]/;
const TRIES = 3;

export function makeProxy({ url, token, model, price, cap, save = () => {}, ask = fetch, silence = 120_000 }) {
  // One name for the whole try, so Workers AI sends every question to the same machine, which remembers what it already read.
  const session = crypto.randomUUID();
  const total = { requests: 0, input: 0, cached: 0, output: 0, cost: 0, seconds: 0, refused: 0, errors: {}, guessed: 0 };
  return createServer(async (request, response) => {
    const stop = (status, message) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: { message, type: "trial" } }));
    if (request.method !== "POST" || request.url !== "/v1/chat/completions") return stop(404, "Only chat completions.");
    if (total.cost >= cap) return total.refused++, save(total), stop(402, "The spending cap is reached.");
    let text = "";
    for await (const chunk of request) text += chunk;
    let answer = "";
    const started = Date.now();
    const count = (usage) => {
      total.requests++;
      total.input += usage.prompt_tokens;
      total.cached += usage.prompt_tokens_details?.cached_tokens ?? 0;
      total.output += usage.completion_tokens;
      total.cost += costOf(price, usage);
    };
    // Without a count from Workers AI, guess high enough (3 letters a token) that the cap still holds.
    const guess = () => (total.guessed++, { prompt_tokens: Math.ceil(text.length / 3), completion_tokens: Math.ceil(answer.length / 3) });
    // Sends the question once. Nothing goes back to the box until the model speaks, so a silent answer can be asked again.
    const once = async (body) => {
      const quiet = new AbortController();
      let timer;
      const wait = () => (clearTimeout(timer), body.stream && (timer = setTimeout(() => quiet.abort(), silence)));
      answer = "";
      wait();
      try {
        const upstream = await ask(url, { method: "POST", signal: quiet.signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-session-affinity": session }, body: JSON.stringify(body) });
        const start = () => {
          const headers = { "content-type": upstream.headers.get("content-type") ?? "application/json" };
          if (upstream.headers.get("retry-after")) headers["retry-after"] = upstream.headers.get("retry-after");
          response.writeHead(upstream.status, headers).write(answer);
        };
        const decoder = new TextDecoder();
        for await (const chunk of upstream.body) {
          const piece = decoder.decode(chunk, { stream: true });
          answer += piece;
          if (SPOKE.test(piece)) wait();
          if (response.headersSent) response.write(piece);
          else if (SPOKE.test(answer)) start();
        }
        if (!response.headersSent) start();
        return upstream;
      } catch (error) {
        if (!quiet.signal.aborted) throw error;
        total.errors.silent = (total.errors.silent ?? 0) + 1;
        count(guess());
        console.error("silent for", silence / 1000, "seconds");
      } finally {
        clearTimeout(timer);
      }
    };
    try {
      const body = { ...JSON.parse(text), model };
      if (body.stream) body.stream_options = { include_usage: true };
      let upstream;
      for (let tries = 0; !upstream && !response.headersSent && tries < TRIES && total.cost < cap; tries++) upstream = await once(body);
      // It went silent partway, or every time: an error, so the harness asks again.
      if (!upstream) return response.headersSent ? response.destroy() : stop(502, "Workers AI went silent.");
      if (!upstream.ok) {
        total.errors[upstream.status] = (total.errors[upstream.status] ?? 0) + 1;
        console.error(upstream.status, answer.slice(0, 500));
        return;
      }
      const counts = [...answer.matchAll(/"usage"\s*:\s*(\{(?:[^{}]|\{[^{}]*\})*\})/g)].map((match) => JSON.parse(match[1])).filter((usage) => usage.prompt_tokens);
      count(counts.at(-1) ?? guess());
      total.seconds += (Date.now() - started) / 1000;
    } catch (error) {
      total.errors.network = (total.errors.network ?? 0) + 1;
      console.error(String(error));
      if (!response.headersSent) stop(502, "Workers AI didn't answer.");
    } finally {
      response.end();
      save(total);
    }
  });
}

if (import.meta.main) {
  const { CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN, MODEL, PRICE, CAP } = process.env;
  makeProxy({
    url: `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`,
    token: CLOUDFLARE_AI_TOKEN, model: MODEL, price: JSON.parse(PRICE), cap: Number(CAP),
    save: (total) => writeFileSync("/out/usage.json", JSON.stringify(total)),
  }).listen(8080, () => console.log("ready"));
}
