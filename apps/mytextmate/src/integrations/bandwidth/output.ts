import type { Output } from "../../core/output";
import { type BandwidthConfig, bandwidthFetch, getToken } from "./client";

const MESSAGING_URL = "https://messaging.bandwidth.com/api/v2/users";

export function bandwidthOutput(config: BandwidthConfig): Output {
  return {
    name: "Bandwidth",
    // 10 segments at most: no text longer than 10 has been delivered since Oct 20, and AT&T refused one of 11 as too long
    // (2026-11-02). 10 segments hold 1,530 plain characters; 1,500 leaves room for the few that count double, like "[".
    maxLength: 1500,
    async send(address, body) {
      const response = await bandwidthFetch("Bandwidth send", `${MESSAGING_URL}/${config.accountId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${await getToken(config)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          applicationId: config.applicationId,
          from: config.fromNumber,
          to: [address],
          text: body,
        }),
      });
      // Bandwidth only accepts the message here; delivery results arrive later by webhook.
      const { id } = await response.json<{ id: string }>();
      return { id };
    },
  };
}
