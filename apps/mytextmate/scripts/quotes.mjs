// Colleges signing themselves up (ADR 0007): each quote, how far along it is, and Mr. Levine's signature.
//   npm run quotes                      every quote, newest first
//   npm run quotes -- sign MTM-1001     saves that he signed the agreement too. Only when he says so: nothing can change after
// Launching a college once all five steps are done: add its name, keyword and Canvas address to the Worker secret
// PAYING_COLLEGES (src/partner.ts).

import { d1 } from "./d1.mjs";

const [what, which] = process.argv.slice(2);
if (what === "sign") {
  const number = Number(/^MTM-(\d{4,})$/.exec(which ?? "")?.[1]) - 1000;
  if (!(number > 0)) throw new Error("usage: npm run quotes -- sign MTM-1001");
  const [signed] = d1(`UPDATE signatures SET countersignedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE quote = ${number} AND endedAt IS NULL AND countersignedAt IS NULL RETURNING name, email, college, price, term, start, agreement`);
  console.log(signed ? `Signed by both: ${JSON.stringify(signed)}` : `${which} has no signature waiting for his`);
} else {
  const rows = d1(`SELECT q.number, q.college, q.students, q.term, q.price, q.reviewedAt, q.keyOnAt, q.keySeen, q.po, q.createdAt, s.name, s.email, s.countersignedAt
    FROM quotes AS q LEFT JOIN signatures AS s ON s.quote = q.number AND s.endedAt IS NULL ORDER BY q.number DESC`);
  for (const q of rows) {
    const steps = [
      `IT ${q.reviewedAt ? "done" : "-"}`,
      `Canvas ${q.keyOnAt ? (q.keySeen ? "on" : "on, they say") : "-"}`,
      `signed ${q.name ? `${q.name} <${q.email}>${q.countersignedAt ? ", and us" : ""}` : "-"}`,
      `PO ${q.po ?? "-"}`,
    ];
    console.log(`MTM-${1000 + q.number}  ${q.createdAt.slice(0, 10)}  ${q.college}, ${q.students.toLocaleString("en-US")} students, $${q.price.toLocaleString("en-US")} a ${q.term}\n          ${steps.join(" | ")}`);
  }
  console.log(`${rows.length} quotes`);
}
