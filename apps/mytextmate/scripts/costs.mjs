// What texts cost, for /reflect (roadmap step 13), counts and dollars only.
//   node scripts/costs.mjs 2026-11-02 @numbers.txt
// 1. Segments per kind of text (digest, reply, reminder, ...) since the date: Bandwidth's segment count for each text to
//    MyTextMate's numbers, matched to the `messages` row that sent it.
// 2. The latest Bandwidth invoice (billed a month behind: October's covers September), split into Bandwidth's own
//    charges, its monthly minimum, carrier fees and taxes.
// 3. What a month costs at the window's pace, in total and per student texted. Bandwidth bills a monthly minimum of
//    its own charges (the invoice's "Minimum Billing Charge" tops it up), so under that floor an extra segment costs only
//    the carrier fee.
// Needs wrangler's login and the investigating Bandwidth login (see docs/operations.md).

import { inflateRawSync } from "node:zlib";
import { bandwidthFetch, env, outboundSince, readNumbers } from "./bandwidth.mjs";
import { d1 } from "./d1.mjs";

const [since, numbers = ""] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(since ?? "")) throw new Error("usage: node scripts/costs.mjs YYYY-MM-DD +1555...,+1555... | @file");
const ours = readNumbers(numbers);
const days = (Date.now() - Date.parse(`${since}T00:00:00Z`)) / 86_400_000;

// 1. Segments per kind.
const sent = (await outboundSince(since)).filter((message) => ours.has(message.destinationTn));
const kindOf = new Map(
  d1(`SELECT messageId, kind FROM messages WHERE direction = 'out' AND createdAt >= '${since}' AND messageId IS NOT NULL`).map((row) => [row.messageId, row.kind]),
);
const kinds = {};
for (const message of sent) {
  const kind = kindOf.get(message.messageId) ?? "not ours";
  const entry = (kinds[kind] ??= { texts: 0, segments: 0, longest: 0 });
  entry.texts++;
  entry.segments += message.segmentCount;
  entry.longest = Math.max(entry.longest, message.segmentCount);
}
for (const entry of Object.values(kinds)) entry.average = round(entry.segments / entry.texts, 2);
const segments = sent.reduce((sum, message) => sum + message.segmentCount, 0);
const students = new Set(sent.map((message) => message.destinationTn)).size;

// 2. The latest invoice.
const invoice = await latestInvoice();
const sum = (rows) => round(rows.reduce((total, row) => total + Number(row.Charge_In_Base_Currency), 0), 2);
const carrierRows = invoice.rows.filter((row) => row.Category === "Messaging" && /network access/i.test(row.Description));
const smsCarrierRows = carrierRows.filter((row) => /SMS Outbound|SMS Network Access Fee/i.test(row.Description));
const outboundRow = invoice.rows.find((row) => row.Description === "SMS Toll-Free Outbound");
const taxes = sum(invoice.rows.filter((row) => row.Category === "Taxes"));
const carrier = sum(carrierRows);
const minimum = sum(invoice.rows.filter((row) => row.Description === "Minimum Billing Charge"));
const total = sum(invoice.rows);
const bandwidthOwn = round(total - carrier - taxes - minimum, 2);
const rates = {
  bandwidthPerSegment: round(Number(outboundRow?.Charge_In_Base_Currency ?? 0) / Number(outboundRow?.Quantity || 1), 5),
  carrierPerSegment: round(sum(smsCarrierRows) / smsCarrierRows.reduce((n, row) => n + Number(row.Quantity), 0), 5),
};
const floor = round(bandwidthOwn + minimum, 2);

// 3. A month at the window's pace.
const monthSegments = Math.round((segments / days) * 30);
const own = Math.max(floor, round(bandwidthOwn - Number(outboundRow?.Charge_In_Base_Currency ?? 0) + monthSegments * rates.bandwidthPerSegment, 2));
const beforeTax = own + monthSegments * rates.carrierPerSegment;
const month = round(beforeTax * (1 + taxes / (total - taxes)), 2);

console.log(
  JSON.stringify(
    {
      window: { since, days: round(days, 1), texts: sent.length, segments, students, byKind: kinds },
      invoice: { file: invoice.name, outboundSegments: Number(outboundRow?.Quantity ?? 0), bandwidthOwn, minimum, carrier, taxes, total, rates },
      monthAtThisPace: { segments: monthSegments, cost: month, perStudentTexted: round(month / students, 2), segmentsBeforeFloorIsPassed: Math.round(floor / rates.bandwidthPerSegment) },
    },
    null,
    2,
  ),
);

function round(n, places) {
  return Math.round(n * 10 ** places) / 10 ** places;
}

// Asks Bandwidth for the last 3 months of invoices (its "INVOICE" billing report: a zip of one CSV and one PDF per
// invoice), waits for it, and returns the newest CSV's rows.
async function latestInvoice() {
  const base = `https://dashboard.bandwidth.com/api/accounts/${env.BANDWIDTH_ACCOUNT_ID}/billingreports`;
  const start = new Date();
  start.setUTCMonth(start.getUTCMonth() - 2, 1);
  const body = `<BillingReport><Type>INVOICE</Type><DateRange><StartDate>${start.toISOString().slice(0, 10)}</StartDate><EndDate>${new Date().toISOString().slice(0, 10)}</EndDate></DateRange></BillingReport>`;
  const created = await bandwidthFetch(base, { method: "POST", headers: { "Content-Type": "application/xml" }, body });
  const report = created.headers.get("location").split("/").pop();
  for (let tries = 0; tries < 40; tries++) {
    const status = (await (await bandwidthFetch(`${base}/${report}`)).text()).match(/<ReportStatus>([^<]*)/)?.[1];
    if (status === "COMPLETED") break;
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
  const zip = Buffer.from(await (await bandwidthFetch(`${base}/${report}/file`)).arrayBuffer());
  const csvs = unzip(zip).filter((file) => file.name.endsWith(".csv")).sort((a, b) => a.name.localeCompare(b.name));
  const newest = csvs.at(-1);
  if (!newest) throw new Error("Bandwidth's invoice report had no CSV");
  const [header, ...lines] = parseCsv(newest.data.toString("utf8"));
  return { name: newest.name, rows: lines.filter((line) => line.length === header.length).map((line) => Object.fromEntries(header.map((key, i) => [key, line[i]]))) };
}

// The files in a zip, read from its central directory (stored or deflated entries, which is all Bandwidth sends).
function unzip(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const files = [];
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    const dataAt = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(dataAt, dataAt + size);
    files.push({ name, data: method === 8 ? inflateRawSync(raw) : raw });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

// Rows of a CSV whose fields may be quoted ("Lazy Texts, LLC").
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push(field), (field = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field), rows.push(row), (row = []), (field = "");
    } else field += c;
  }
  if (field || row.length) row.push(field), rows.push(row);
  return rows;
}
