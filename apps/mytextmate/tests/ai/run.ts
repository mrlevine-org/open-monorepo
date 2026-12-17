// Runs every case in cases.ts against the real AI and lists the misses.
//   npm run test:ai          one round
//   npm run test:ai -- 3     three rounds (the AI can answer differently each time)
//   npm run test:ai -- 3 wed only the cases whose text contains "wed"
//
// Needs .dev.vars with ALLOW_TEST_SEND=true (it turns on /test-interpret) and a Cloudflare login, because Workers AI
// always runs on Cloudflare. Nothing is saved or texted.

import { spawn, spawnSync } from "node:child_process";
import { cases } from "./cases.ts";
import { matches } from "./helpers.ts";

const PORT = 8799;
const rounds = Number(process.argv[2] ?? 1);
// Texts that hold any of these words, split by "|" (e.g. "dentist|essay").
const only = process.argv[3]?.toLowerCase().split("|");
const selected = only ? cases.filter((testCase) => only.some((words) => testCase.text.toLowerCase().includes(words))) : cases;

// Its own process group, so stopping it also stops the wrangler and workerd processes npx starts.
// Windows has no process groups and can only start npx through a shell, so there taskkill stops the whole tree.
const windows = process.platform === "win32";
const command = `npx wrangler dev --port ${PORT} --show-interactive-dev-session=false`;
const worker = windows
  ? spawn(command, { stdio: ["ignore", "pipe", "pipe"], shell: true })
  : spawn("npx", command.split(" ").slice(1), { stdio: ["ignore", "pipe", "pipe"], detached: true });
const stopWorker = () =>
  windows ? spawnSync("taskkill", ["/pid", String(worker.pid), "/T", "/F"]) : process.kill(-worker.pid!, "SIGTERM");
await new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("the local Worker didn't start within 60 seconds")), 60_000);
  worker.stdout.on("data", (chunk) => {
    if (String(chunk).includes("Ready on")) {
      clearTimeout(timer);
      resolve();
    }
  });
  worker.on("exit", (code) => reject(new Error(`the local Worker exited early with code ${code}`)));
});

let passed = 0;
const misses: string[] = [];
const started = Date.now();
try {
  for (let round = 1; round <= rounds; round++) {
    for (const testCase of selected) {
      const params = new URLSearchParams({ text: testCase.text, ...(testCase.events && { events: testCase.events }) });
      if (testCase.previous) {
        params.set("previousText", testCase.previous.text);
        params.set("previousReply", testCase.previous.reply);
      }
      if (testCase.lastSent) params.set("lastSent", testCase.lastSent);
      const url = `http://localhost:${PORT}/test-interpret?${params}`;
      let actual: unknown;
      try {
        actual = await (await fetch(url, { signal: AbortSignal.timeout(120_000) })).json();
      } catch (error) {
        actual = `request failed: ${error}`;
      }
      const ok = "expect" in testCase ? matches(actual, testCase.expect) : testCase.oneOf.some((option) => matches(actual, option));
      if (ok) passed++;
      else misses.push(`"${testCase.text}" -> ${JSON.stringify(actual)}`);
      process.stdout.write(ok ? "." : "x");
    }
  }
} finally {
  stopWorker();
}

const total = selected.length * rounds;
const seconds = ((Date.now() - started) / 1000 / total).toFixed(1);
console.log(`\n${passed}/${total} passed, ${seconds}s per text`);
for (const miss of misses) console.log(`  MISS ${miss}`);
process.exit(misses.length ? 1 : 0);
