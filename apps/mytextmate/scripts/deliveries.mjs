// Delivery results from Bandwidth's message records, for /reflect.
//   node scripts/deliveries.mjs 2026-10-23 +15551234567,+15557654321
//   node scripts/deliveries.mjs 2026-10-23 @numbers.txt   (one number per line, for thousands of users)
// Counts outbound texts by status (DELIVERED, FAILED, ...) to the given numbers since the date, and lists the ones a
// carrier refused (FAILED or UNDELIVERED, like AT&T's 4751 for a text too long), by the last 4 digits of the number.
// Only those numbers count, because legacy texted other people from the same number until move day (2026-11-02).
// Needs the investigating login in ~/secrets/bandwidth-claude.env (see docs/operations.md). Never prints the login.

import { outboundSince, readNumbers } from "./bandwidth.mjs";

const [since, numbers = ""] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(since ?? "")) throw new Error("usage: node scripts/deliveries.mjs YYYY-MM-DD +1555...,+1555... | @file");
const ours = readNumbers(numbers);

const toUs = (await outboundSince(since)).filter((message) => ours.has(message.destinationTn));
const byStatus = {};
for (const message of toUs) byStatus[message.messageStatus] = (byStatus[message.messageStatus] ?? 0) + 1;
const refused = toUs.filter((message) => message.messageStatus === "FAILED" || message.messageStatus === "UNDELIVERED");
const byError = {};
for (const message of refused) {
  const key = `${message.messageStatus} ${message.errorCode} ${message.carrierName ?? ""}`.trim();
  byError[key] = (byError[key] ?? 0) + 1;
}
const failed = refused
  .slice(0, 20)
  .map((message) => ({ time: message.receiveTime, to: `...${message.destinationTn.slice(-4)}`, status: message.messageStatus, errorCode: message.errorCode, carrier: message.carrierName, segments: message.segmentCount }));

console.log(JSON.stringify({ since, outbound: toUs.length, byStatus, byError, failed, listed: `${failed.length} of ${refused.length}` }, null, 2));
