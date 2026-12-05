import assert from "node:assert/strict";
import { test } from "node:test";
import { collectFields, MAX_PER_DAY, thanksPath } from "../src/forms.ts";
import worker from "../src/index.ts";
import { testEnv, testMailer } from "./fakes.ts";

async function setup(options: { failMail?: boolean } = {}) {
  const { mailer, sent } = testMailer();
  const failing = { send: async () => { throw new Error("mail down"); } };
  const env = testEnv({ EMAIL: options.failMail ? failing : mailer });
  await env.DB.prepare("INSERT INTO owners (id, email, created_at) VALUES ('o1', 'baker@example.com', 0)").bind().run();
  await env.DB.prepare("INSERT INTO sites (name, owner_id, title, created_at) VALUES ('crumbs', 'o1', 'Crumbs', 0)").bind().run();
  const submit = (fields: Record<string, string> | [string, string][], host = "crumbs.heyyy.website") =>
    worker.fetch(new Request(`https://${host}/api/form`, { method: "POST", body: new URLSearchParams(fields as Record<string, string>) }), env);
  return { env, sent, submit };
}

test("a submission is emailed to the owner, every field as sent, with replies going to the visitor", async () => {
  const { sent, submit } = await setup();
  const response = await submit([["Name", "Sam"], ["Email", "sam@example.com"], ["Order", "2 loaves\n1 cake"], ["Cakes", "Red Velvet"], ["Cakes", "Confetti"], ["Notes", "  "], ["website", ""]]);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Your message was sent/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "baker@example.com");
  assert.deepEqual(sent[0].from, { email: "signin@heyyy.website", name: "Crumbs (via heyyy)" });
  assert.deepEqual(sent[0].replyTo, { email: "sam@example.com", name: "Sam" });
  assert.equal(sent[0].subject, "Crumbs: new message from your site");
  assert.equal(sent[0].text, "Name: Sam\nEmail: sam@example.com\nOrder: 2 loaves\n1 cake\nCakes: Red Velvet, Confetti");
  assert.match(sent[0].html, /<th align="left" valign="top">Order<\/th><td>2 loaves<br>1 cake<\/td>/);
});

test("what visitors type can't break the email's HTML", async () => {
  const { sent, submit } = await setup();
  await submit({ "<b>Name</b>": "<script>alert(1)</script>" });
  assert.doesNotMatch(sent[0].html, /<script>|<b>Name/);
});

test("a form with no email field has no reply-to, and a bad one is ignored", async () => {
  const { sent, submit } = await setup();
  await submit({ Name: "Sam" });
  await submit({ Name: "Sam", Email: "not an email" });
  assert.equal(sent[0].replyTo, undefined);
  assert.equal(sent[1].replyTo, undefined);
});

test("a filled-in trap is dropped as if it worked: no email, and it isn't counted", async () => {
  const { env, sent, submit } = await setup();
  const response = await submit({ Name: "Bot", website: "http://spam.example" });
  assert.equal(response.status, 200);
  assert.equal(sent.length, 0);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM form_counts").bind().first<{ n: number }>())!.n, 0);
});

test("after the form is sent the visitor goes to the site's own thank-you page, but never to another address", async () => {
  const { submit } = await setup();
  const ok = await submit({ Name: "Sam", _thanks: "/order-received/" });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "https://crumbs.heyyy.website/order-received/");
  for (const bad of ["https://evil.example/", "//evil.example/", "/\\evil.example", "javascript:alert(1)", "thanks", ""]) {
    assert.equal(thanksPath(bad), null, bad);
  }
  assert.match(await (await submit({ Name: "Sam", _thanks: "//evil.example" })).text(), /Your message was sent/);
});

test("a site gets 50 submissions a day, then a page that says so, and nothing more is sent", async () => {
  const { env, sent, submit } = await setup();
  for (let i = 0; i < MAX_PER_DAY; i++) assert.equal((await submit({ Name: `n${i}` })).status, 200);
  const over = await submit({ Name: "too many" });
  assert.equal(over.status, 429);
  assert.match(await over.text(), /Crumbs has had a lot of messages today/);
  assert.equal(sent.length, MAX_PER_DAY);
  // Another day starts again, and yesterday's count is deleted.
  await env.DB.prepare("UPDATE form_counts SET day = day - 86400000").bind().run();
  assert.equal((await submit({ Name: "new day" })).status, 200);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM form_counts").bind().first<{ n: number }>())!.n, 1);
});

test("an empty form, a missing site and a failed email each say so plainly, and keep nothing", async () => {
  const { env, sent, submit } = await setup();
  const empty = await submit({ Name: " ", Notes: "" });
  assert.equal(empty.status, 400);
  assert.match(await empty.text(), /The form was empty/);
  assert.equal((await submit({ Name: "Sam" }, "nobody.heyyy.website")).status, 404);
  assert.equal(sent.length, 0);
  const failing = await setup({ failMail: true });
  const failed = await failing.submit({ Name: "Sam" });
  assert.equal(failed.status, 500);
  assert.match(await failed.text(), /couldn't send your message/);
  // Only a count is ever kept.
  const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").bind().all<{ name: string }>();
  assert.ok(!tables.results.some((t) => /form_(data|submissions|messages)/.test(t.name)));
});

test("fields are tidied: blanks and heyyy's own fields left out, names and values capped, repeats joined", () => {
  const form = new FormData();
  form.append("A", " x ");
  form.append("A", "y");
  form.append("B", "");
  form.append("website", "z");
  form.append("_thanks", "/t/");
  form.append("L".repeat(300), "v".repeat(3000));
  const rows = collectFields(form);
  assert.deepEqual(rows[0], ["A", "x, y"]);
  assert.equal(rows.length, 2);
  assert.equal(rows[1][0].length, 100);
  assert.equal(rows[1][1].length, 2000);
});
