// Bandwidth's invoices, saved by the Worker itself for the admin park's cost per student (Mr. Levine, 2026-11-12: a live
// estimate from each text's segments, checked against the real invoice, both automated). Bandwidth bills on the 7th
// for the month before. Its "INVOICE" billing report is made on request: ask, wait for it to be ready, then download a
// zip of one CSV and one PDF per invoice. Asked at most once a day, read on the next minutes' runs. Dollars only.
// Uses its own Bandwidth login with only the Billing reports role (BANDWIDTH_BILLING_CLIENT_ID and _SECRET), apart from
// the login that sends texts; without it, nothing happens.

export interface BillingLogin {
  accountId?: string;
  clientId?: string;
  clientSecret?: string;
}

const ASK_HOUR = 13; // UTC: 8 or 9 AM Eastern

export async function saveInvoices(db: D1Database, login: BillingLogin, now: Date): Promise<void> {
  if (!login.accountId || !login.clientId || !login.clientSecret) return;
  const base = `https://dashboard.bandwidth.com/api/accounts/${login.accountId}/billingreports`;
  const pending = await db.prepare("SELECT id, requestedAt FROM billingRequests WHERE doneAt IS NULL ORDER BY requestedAt DESC LIMIT 1").first<{ id: string; requestedAt: string }>();
  if (pending) {
    if (Date.parse(pending.requestedAt) > now.getTime() - 60_000) return;
    const done = (error: string | null) =>
      db.prepare("UPDATE billingRequests SET doneAt = ?, error = ? WHERE id = ?").bind(now.toISOString(), error, pending.id).run();
    try {
      const token = await bandwidthToken(login);
      const status = (await (await call(`${base}/${pending.id}`, token)).text()).match(/<ReportStatus>([^<]*)/)?.[1];
      if (status !== "COMPLETED") {
        if (Date.parse(pending.requestedAt) < now.getTime() - 86_400_000) await done(`never ready: ${status}`);
        return;
      }
      const files = await unzip(new Uint8Array(await (await call(`${base}/${pending.id}/file`, token)).arrayBuffer()));
      for (const file of files.filter((each) => each.name.endsWith(".csv"))) await saveInvoice(db, file.name, new TextDecoder().decode(file.data));
      await done(null);
      console.log(`Saved Bandwidth invoices: ${files.filter((each) => each.name.endsWith(".csv")).map((each) => each.name).join(", ")}`);
    } catch (error) {
      await done(error instanceof Error ? error.message.slice(0, 300) : String(error));
      console.error(`Bandwidth invoices failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return;
  }
  // Once a day, ask when this month's invoice (from the 8th on) or any invoice is missing.
  if (now.getUTCHours() !== ASK_HOUR || now.getUTCMinutes() !== 5) return;
  const latest = await db.prepare("SELECT MAX(invoiceDate) AS date FROM invoices").first<{ date: string | null }>();
  const month = now.toISOString().slice(0, 7);
  if (latest?.date && (latest.date >= `${month}-01` || now.getUTCDate() < 8)) return;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)).toISOString().slice(0, 10);
  const body = `<BillingReport><Type>INVOICE</Type><DateRange><StartDate>${start}</StartDate><EndDate>${now.toISOString().slice(0, 10)}</EndDate></DateRange></BillingReport>`;
  try {
    const created = await call(base, await bandwidthToken(login), { method: "POST", headers: { "Content-Type": "application/xml" }, body });
    const id = created.headers.get("location")?.split("/").pop();
    if (id) await db.prepare("INSERT OR IGNORE INTO billingRequests (id, requestedAt) VALUES (?, ?)").bind(id, now.toISOString()).run();
  } catch (error) {
    console.error(`Bandwidth invoice request failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// One invoice's CSV, summed the way scripts/costs.mjs does, saved (again) by its file name.
export async function saveInvoice(db: D1Database, file: string, csv: string) {
  const [header, ...lines] = parseCsv(csv);
  const rows = lines.filter((line) => line.length === header.length).map((line) => Object.fromEntries(header.map((key, i) => [key, line[i]])));
  const dollars = (list: Record<string, string>[]) => Math.round(list.reduce((total, row) => total + Number(row.Charge_In_Base_Currency || 0), 0) * 100) / 100;
  const count = (list: Record<string, string>[]) => list.reduce((total, row) => total + Number(row.Quantity || 0), 0);
  const carrierRows = rows.filter((row) => row.Category === "Messaging" && /network access/i.test(row.Description));
  const carrierSms = carrierRows.filter((row) => /SMS Outbound|SMS Network Access Fee/i.test(row.Description));
  const outbound = rows.filter((row) => row.Description === "SMS Toll-Free Outbound");
  // Received texts are billed too, at their own rates (carriers' fees differ, and Verizon charges none).
  const inbound = rows.filter((row) => row.Description === "SMS Toll-Free Inbound");
  const carrierInbound = carrierRows.filter((row) => /SMS Inbound/i.test(row.Description));
  const taxes = dollars(rows.filter((row) => row.Category === "Taxes"));
  const minimum = dollars(rows.filter((row) => row.Description === "Minimum Billing Charge"));
  const carrier = dollars(carrierRows);
  const total = dollars(rows);
  const dates = rows.flatMap((row) => [row.Service_Start, row.Service_End]).filter((date) => /^\d{4}-\d\d-\d\d/.test(date ?? "")).sort();
  const [, y, m, d] = file.match(/_(\d{4})_(\d\d)_(\d\d)\.csv$/) ?? [];
  await db
    .prepare(
      `INSERT INTO invoices (file, invoiceDate, periodStart, periodEnd, total, own, minimum, carrier, taxes, segments, outbound, carrierSms, carrierSegments, inboundSegments, inbound, carrierInbound)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (file) DO UPDATE SET total = excluded.total, own = excluded.own, minimum = excluded.minimum, carrier = excluded.carrier,
          taxes = excluded.taxes, segments = excluded.segments, outbound = excluded.outbound, carrierSms = excluded.carrierSms,
          carrierSegments = excluded.carrierSegments, inboundSegments = excluded.inboundSegments, inbound = excluded.inbound,
          carrierInbound = excluded.carrierInbound, periodStart = excluded.periodStart, periodEnd = excluded.periodEnd`,
    )
    .bind(
      file,
      y ? `${y}-${m}-${d}` : new Date().toISOString().slice(0, 10),
      dates[0]?.slice(0, 10) ?? null,
      dates[dates.length - 1]?.slice(0, 10) ?? null,
      total,
      Math.round((total - carrier - taxes - minimum) * 100) / 100,
      minimum,
      carrier,
      taxes,
      count(outbound),
      dollars(outbound),
      dollars(carrierSms),
      count(carrierSms),
      count(inbound),
      dollars(inbound),
      dollars(carrierInbound),
    )
    .run();
}

async function bandwidthToken(login: BillingLogin): Promise<string> {
  const response = await fetch("https://api.bandwidth.com/api/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${login.clientId}:${login.clientSecret}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!response.ok) throw new Error(`token: ${response.status}`);
  return ((await response.json()) as { access_token: string }).access_token;
}

async function call(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers as Record<string, string>) } });
  if (!response.ok) throw new Error(`${url.split("/billingreports")[1] ?? url}: ${response.status}`);
  return response;
}

// The files in a zip, from its central directory (stored or deflated entries, all Bandwidth sends).
export async function unzip(zip: Uint8Array): Promise<{ name: string; data: Uint8Array }[]> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files: { name: string; data: Uint8Array }[] = [];
  for (let i = 0; i < count; i++) {
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true), extraLength = view.getUint16(at + 30, true), commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength));
    const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = zip.subarray(dataAt, dataAt + size);
    const data = method === 8 ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()) : raw;
    files.push({ name, data });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

// Rows of a CSV whose fields may be quoted ("Lazy Texts, LLC").
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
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
