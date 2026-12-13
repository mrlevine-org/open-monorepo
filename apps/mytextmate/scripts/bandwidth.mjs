// Bandwidth's records for /reflect's scripts (deliveries.mjs, costs.mjs), with the investigating login in
// ~/secrets/bandwidth-claude.env (see docs/operations.md). Never prints the login.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";

export const env = Object.fromEntries(
  readFileSync(`${homedir()}/secrets/bandwidth-claude.env`, "utf8")
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/=(.*)/s).slice(0, 2)),
);

const tokenResponse = await fetch("https://api.bandwidth.com/api/v1/oauth2/token", {
  method: "POST",
  headers: {
    Authorization: `Basic ${btoa(`${env.BANDWIDTH_CLIENT_ID}:${env.BANDWIDTH_CLIENT_SECRET}`)}`,
    "Content-Type": "application/x-www-form-urlencoded",
  },
  body: "grant_type=client_credentials",
});
if (!tokenResponse.ok) throw new Error(`Bandwidth token request failed: ${tokenResponse.status}`);
const { access_token } = await tokenResponse.json();

// One request, tried up to 3 times: a long search over thousands of texts can drop its connection (2026-11-02).
export async function bandwidthFetch(url, init = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${access_token}`, ...init.headers } });
      if (!response.ok) throw new Error(`Bandwidth ${url}: ${response.status} ${await response.text()}`);
      return response;
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
}

// Every outbound text since the date (YYYY-MM-DD), following Bandwidth's pages until there are none left.
export async function outboundSince(since) {
  const messages = [];
  let pageToken;
  do {
    const url = new URL(`https://messaging.bandwidth.com/api/v2/users/${env.BANDWIDTH_ACCOUNT_ID}/messages`);
    url.searchParams.set("messageDirection", "OUTBOUND");
    url.searchParams.set("fromDateTime", `${since}T00:00:00.000Z`);
    url.searchParams.set("toDateTime", new Date().toISOString());
    url.searchParams.set("limit", "1000");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const page = await (await bandwidthFetch(url, { headers: { Accept: "application/json" } })).json();
    messages.push(...page.messages);
    pageToken = page.pageInfo?.nextPageToken;
  } while (pageToken);
  return messages;
}

// The numbers MyTextMate texts, from "+1555...,+1555..." or "@file" (one per line, for thousands of users).
export function readNumbers(numbers = "") {
  const list = numbers.startsWith("@") ? readFileSync(numbers.slice(1), "utf8") : numbers;
  return new Set(list.split(/[\s,]+/).filter(Boolean));
}
