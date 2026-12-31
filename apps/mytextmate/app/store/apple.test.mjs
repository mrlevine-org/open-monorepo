// The whole trip to the App Store against a pretend Apple, which keeps what it's sent.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appStore } from "./apple.mjs";
import { ageRating, notes, words } from "./words.mjs";

const folder = mkdtempSync(join(tmpdir(), "pictures-"));
for (const name of ["iphone-1-preview.jpg", "iphone-2-events.jpg", "ipad-1-preview.jpg"]) writeFileSync(join(folder, name), name);

function pretend(versions, more = {}) {
  const sent = [];
  let made = 0;
  const answers = {
    "GET apps": [{ id: "app" }],
    "GET builds": [{ id: "build" }],
    "GET apps/app/appStoreVersions": versions.map(([id, versionString, appVersionState]) => ({ id, attributes: { versionString, appVersionState } })),
    "GET apps/app/appInfos": [{ id: "old", attributes: { state: "READY_FOR_DISTRIBUTION" } }, { id: "info", attributes: { state: "PREPARE_FOR_SUBMISSION" } }],
    "GET appInfos/info/appInfoLocalizations": [{ id: "name" }],
    "GET appInfos/info/ageRatingDeclaration": { id: "age" },
    "GET appStoreVersions/live/appStoreReviewDetail": { id: "d1", attributes: { contactFirstName: "Pat", contactEmail: "kept" } },
    "GET reviewSubmissions": [],
    ...more,
  };
  const fetch = async (address, { method, body }) => {
    const reply = (status, answer) => ({ ok: status < 400, status, json: async () => answer });
    if (address.startsWith("https://upload.example/")) return sent.push(["UPLOAD", String(body)]), reply(200, {});
    const path = address.replace("https://api.appstoreconnect.apple.com/v1/", "").split("?")[0];
    const data = body && JSON.parse(body).data;
    if (method !== "GET") sent.push([`${method} ${path}`, data]);
    if (method === "DELETE") return reply(204);
    const known = answers[`${method} ${path}`];
    if (known?.errors) return reply(409, known);
    if (known) return reply(200, { data: known, included: [{ type: "preReleaseVersions", attributes: { version: "3.0.0" } }] });
    if (method === "GET" && path.endsWith("/appStoreVersionLocalizations")) return reply(200, { data: [{ id: "page" }] });
    if (method === "GET" && path.endsWith("/appScreenshotSets")) return reply(200, { data: [{ id: "oldset" }] });
    if (method === "GET" && path.startsWith("appScreenshots/")) return reply(200, { data: { attributes: { assetDeliveryState: { state: "COMPLETE" } } } });
    if (method === "GET") return reply(200, { data: path.endsWith("/items") ? [] : null });
    const id = path.includes("/") ? path.split("/")[1] : `new${++made}`;
    const uploadOperations = data.attributes?.fileSize && [{ method: "PUT", url: `https://upload.example/${id}`, offset: 0, length: data.attributes.fileSize, requestHeaders: [] }];
    return reply(201, { data: { id, attributes: { uploadOperations } } });
  };
  return { store: appStore("token", { fetch, wait: async () => {}, log: () => {} }), sent, of: (what) => sent.filter(([each]) => each === what).map(([, data]) => data) };
}

test("filling makes the version, and sends nothing to the reviewers", async () => {
  const { store, sent, of } = pretend([["live", "2.1.1", "READY_FOR_DISTRIBUTION"]]);
  await store.fill("116", folder, { phone: "5555550100", code: "000000" });
  const [version] = of("POST appStoreVersions");
  assert.equal(version.attributes.versionString, "3.0.0");
  assert.equal(version.attributes.releaseType, "MANUAL"); // it waits for his go
  assert.equal(version.relationships.build.data.id, "build");
  assert.equal(of("PATCH appStoreVersionLocalizations/page")[0].attributes.description, words.description);
  assert.equal(of("PATCH appInfoLocalizations/name")[0].attributes.subtitle, words.subtitle);
  assert.deepEqual(of("PATCH ageRatingDeclarations/age")[0].attributes, ageRating);
  const [detail] = of("POST appStoreReviewDetails");
  assert.equal(detail.attributes.demoAccountName, "5555550100");
  assert.equal(detail.attributes.contactEmail, "kept");
  assert.equal(of("DELETE appScreenshotSets/oldset").length, 1);
  assert.deepEqual(of("UPLOAD"), ["iphone-1-preview.jpg", "iphone-2-events.jpg", "ipad-1-preview.jpg"]);
  assert.ok(!sent.some(([what]) => what.includes("reviewSubmission")));
});

test("filling again changes the same version", async () => {
  const { store, of } = pretend([["draft", "3.0.0", "PREPARE_FOR_SUBMISSION"], ["live", "2.1.1", "READY_FOR_DISTRIBUTION"]]);
  await store.fill("117", folder, { phone: "5555550100", code: "000000" });
  assert.equal(of("POST appStoreVersions").length, 0);
  assert.equal(of("PATCH appStoreVersions/draft").length, 1);
});

test("a version with the reviewers is left alone", async () => {
  const { store, sent } = pretend([["draft", "3.0.0", "IN_REVIEW"]]);
  await assert.rejects(store.fill("116", folder, { phone: "5555550100", code: "000000" }), /IN_REVIEW/);
  assert.equal(sent.length, 0);
});

test("sending it says what Apple still needs", async () => {
  const errors = [{ detail: "Not ready", meta: { associatedErrors: { "/v1/apps/app": [{ detail: "Answer the privacy questions" }] } } }];
  const { store } = pretend([["draft", "3.0.0", "PREPARE_FOR_SUBMISSION"]], { "POST reviewSubmissionItems": { errors } });
  await assert.rejects(store.submit(), /Answer the privacy questions/);
});

test("sending it, then releasing it", async () => {
  const draft = pretend([["draft", "3.0.0", "PREPARE_FOR_SUBMISSION"]]);
  await draft.store.submit();
  assert.equal(draft.sent.at(-1)[1].attributes.submitted, true);
  await assert.rejects(draft.store.release(), /No approved version/);
  const approved = pretend([["draft", "3.0.0", "PENDING_DEVELOPER_RELEASE"]]);
  await approved.store.release();
  assert.equal(approved.of("POST appStoreVersionReleaseRequests").length, 1);
});

test("the words fit Apple's limits", () => {
  for (const [name, most] of [["subtitle", 30], ["promotionalText", 170], ["keywords", 100], ["description", 4000], ["whatsNew", 4000]]) assert.ok(words[name].length <= most, name);
  assert.ok(notes("(555) 555-0100", "000000").includes("(555) 555-0100"));
});
