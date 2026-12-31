// The App Store, without the clicking (#1339). Mr. Levine says go before each of these runs:
//   node store/apple.mjs fill <build number> <folder of pictures>   makes the version, with its words, pictures and build
//   node store/apple.mjs submit                                     sends it to Apple's reviewers
//   node store/apple.mjs release                                    gives an approved version to everyone
// Apple's privacy questions have no way in for a program, so those are answered by hand, and only when an answer changes.
// It needs KEY, KEY_ID and ISSUER_ID, and to fill, STORE_REVIEW: the demo account, as JSON.
import { createHash, createPrivateKey, sign } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ageRating, notes, words } from "./words.mjs";

const API = "https://api.appstoreconnect.apple.com/v1/";
const LOCALE = "en-US";
const EDITABLE = ["PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED", "INVALID_BINARY"];
const SCREENS = { iphone: "APP_IPHONE_67", ipad: "APP_IPAD_PRO_3GEN_129" };

export function tokenFrom({ KEY, KEY_ID, ISSUER_ID }, now = Math.floor(Date.now() / 1000)) {
  const encode = (part) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const claims = `${encode({ alg: "ES256", kid: KEY_ID, typ: "JWT" })}.${encode({ iss: ISSUER_ID, iat: now, exp: now + 900, aud: "appstoreconnect-v1" })}`;
  return `${claims}.${sign("sha256", Buffer.from(claims), { key: createPrivateKey(KEY), dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

export function appStore(token, { fetch = globalThis.fetch, wait = (ms) => new Promise((done) => setTimeout(done, ms)), log = console.log } = {}) {
  async function ask(method, path, body) {
    const response = await fetch(API + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body && { body: JSON.stringify({ data: body }) }) });
    const answer = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (response.ok) return answer;
    // Apple says what's missing before a version can be sent in associatedErrors.
    const errors = (answer.errors ?? []).flatMap((error) => [error, ...Object.values(error.meta?.associatedErrors ?? {}).flat()]);
    throw new Error(`Apple answered ${response.status} to ${method} ${path.split("?")[0]}:\n${errors.map((error) => `- ${error.detail ?? error.title ?? error.code}`).join("\n")}`);
  }
  const link = (type, id) => ({ data: { type, id } });
  const theApp = async () => {
    const { data } = await ask("GET", "apps?filter[bundleId]=com.mytextmate.mytextmate");
    if (!data.length) throw new Error("This key can't see an app named com.mytextmate.mytextmate.");
    return data[0].id;
  };
  const versionsOf = async (app) => (await ask("GET", `apps/${app}/appStoreVersions?filter[platform]=IOS&limit=50`)).data;
  const stateOf = (version) => version.attributes.appVersionState;

  async function fill(number, folder, { phone, code }) {
    const app = await theApp();
    const found = await ask("GET", `builds?filter[app]=${app}&filter[version]=${number}&filter[processingState]=VALID&include=preReleaseVersion`);
    if (!found.data.length) throw new Error(`Apple has no build ${number} that's ready.`);
    const build = found.data[0].id;
    const versionString = found.included.find((each) => each.type === "preReleaseVersions").attributes.version;

    const versions = await versionsOf(app);
    const live = versions.find((version) => stateOf(version) === "READY_FOR_DISTRIBUTION");
    const settled = ["READY_FOR_DISTRIBUTION", "REPLACED_WITH_NEW_VERSION"];
    const open = versions.find((version) => !settled.includes(stateOf(version)));
    if (open && !EDITABLE.includes(stateOf(open))) throw new Error(`Version ${open.attributes.versionString} is ${stateOf(open)}, so it can't change now.`);
    // Approved versions wait for Mr. Levine's go.
    const attributes = { versionString, copyright: words.copyright, releaseType: "MANUAL" };
    const version = open
      ? (await ask("PATCH", `appStoreVersions/${open.id}`, { type: "appStoreVersions", id: open.id, attributes, relationships: { build: link("builds", build) } })).data.id
      : (await ask("POST", "appStoreVersions", { type: "appStoreVersions", attributes: { platform: "IOS", ...attributes }, relationships: { app: link("apps", app), build: link("builds", build) } })).data.id;
    log(`Version ${versionString} has build ${number}.`);

    const [page] = (await ask("GET", `appStoreVersions/${version}/appStoreVersionLocalizations?filter[locale]=${LOCALE}`)).data;
    const { subtitle, copyright, ...pageWords } = words;
    await ask("PATCH", `appStoreVersionLocalizations/${page.id}`, { type: "appStoreVersionLocalizations", id: page.id, attributes: pageWords });
    const info = (await ask("GET", `apps/${app}/appInfos`)).data.find((each) => EDITABLE.includes(each.attributes.state));
    if (!info) throw new Error("Apple has no open app information, so the subtitle can't change.");
    const [name] = (await ask("GET", `appInfos/${info.id}/appInfoLocalizations?filter[locale]=${LOCALE}`)).data;
    await ask("PATCH", `appInfoLocalizations/${name.id}`, { type: "appInfoLocalizations", id: name.id, attributes: { subtitle } });
    log("Its words are in.");
    const { data: age } = await ask("GET", `appInfos/${info.id}/ageRatingDeclaration`);
    await ask("PATCH", `ageRatingDeclarations/${age.id}`, { type: "ageRatingDeclarations", id: age.id, attributes: ageRating });
    log("Its age questions are answered.");

    // The reviewer's sign-in. Who Apple calls stays as it was on the last version, and never shows here.
    const detailOf = async (id) => (await ask("GET", `appStoreVersions/${id}/appStoreReviewDetail`)).data;
    const signIn = { demoAccountName: phone, demoAccountPassword: code, demoAccountRequired: true, notes: notes(`(${phone.slice(0, 3)}) ${phone.slice(3, 6)}-${phone.slice(6)}`, code) };
    const detail = await detailOf(version);
    if (detail) await ask("PATCH", `appStoreReviewDetails/${detail.id}`, { type: "appStoreReviewDetails", id: detail.id, attributes: signIn });
    else {
      const { contactFirstName, contactLastName, contactPhone, contactEmail } = (live && (await detailOf(live.id)))?.attributes ?? {};
      await ask("POST", "appStoreReviewDetails", { type: "appStoreReviewDetails", attributes: { contactFirstName, contactLastName, contactPhone, contactEmail, ...signIn }, relationships: { appStoreVersion: link("appStoreVersions", version) } });
    }
    log("The reviewer's sign-in is in.");

    // A new version starts with the last one's pictures, so those go first.
    for (const set of (await ask("GET", `appStoreVersionLocalizations/${page.id}/appScreenshotSets?limit=50`)).data) await ask("DELETE", `appScreenshotSets/${set.id}`);
    const sent = [];
    for (const [device, screenshotDisplayType] of Object.entries(SCREENS)) {
      const files = readdirSync(folder).filter((file) => file.startsWith(`${device}-`)).sort();
      if (!files.length) throw new Error(`There are no ${device} pictures in ${folder}.`);
      const set = await ask("POST", "appScreenshotSets", { type: "appScreenshotSets", attributes: { screenshotDisplayType }, relationships: { appStoreVersionLocalization: link("appStoreVersionLocalizations", page.id) } });
      for (const fileName of files) sent.push(await sendPicture(set.data.id, fileName, readFileSync(join(folder, fileName)))); // one at a time, so they stay in order
    }
    for (const { id, fileName } of sent) await pictureReady(id, fileName);
    log(`Its ${sent.length} pictures are in. Nothing is sent to Apple's reviewers yet.`);
  }

  async function sendPicture(set, fileName, bytes) {
    const { data } = await ask("POST", "appScreenshots", { type: "appScreenshots", attributes: { fileName, fileSize: bytes.length }, relationships: { appScreenshotSet: link("appScreenshotSets", set) } });
    for (const { method, url, offset, length, requestHeaders } of data.attributes.uploadOperations) {
      const response = await fetch(url, { method, headers: Object.fromEntries(requestHeaders.map(({ name, value }) => [name, value])), body: bytes.subarray(offset, offset + length) });
      if (!response.ok) throw new Error(`${fileName} didn't upload: ${response.status}`);
    }
    await ask("PATCH", `appScreenshots/${data.id}`, { type: "appScreenshots", id: data.id, attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(bytes).digest("hex") } });
    return { id: data.id, fileName };
  }

  async function pictureReady(id, fileName) {
    for (let tries = 0; tries < 40; tries++) {
      const { state, errors } = (await ask("GET", `appScreenshots/${id}`)).data.attributes.assetDeliveryState;
      if (state === "COMPLETE") return;
      if (state === "FAILED") throw new Error(`Apple refused ${fileName}: ${(errors ?? []).map((error) => error.description ?? error.code).join(", ")}`);
      await wait(3000);
    }
    throw new Error(`Apple is still working on ${fileName}.`);
  }

  async function submit() {
    const app = await theApp();
    const version = (await versionsOf(app)).find((each) => EDITABLE.includes(stateOf(each)));
    if (!version) throw new Error("There's no version to send.");
    // One that stopped partway is finished, not started again.
    const [started] = (await ask("GET", `reviewSubmissions?filter[app]=${app}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW`)).data;
    const submission = started?.id ?? (await ask("POST", "reviewSubmissions", { type: "reviewSubmissions", attributes: { platform: "IOS" }, relationships: { app: link("apps", app) } })).data.id;
    const items = (await ask("GET", `reviewSubmissions/${submission}/items`)).data;
    if (!items.length) await ask("POST", "reviewSubmissionItems", { type: "reviewSubmissionItems", relationships: { reviewSubmission: link("reviewSubmissions", submission), appStoreVersion: link("appStoreVersions", version.id) } });
    await ask("PATCH", `reviewSubmissions/${submission}`, { type: "reviewSubmissions", id: submission, attributes: { submitted: true } });
    log(`Version ${version.attributes.versionString} is with Apple's reviewers. Once approved, it waits for Mr. Levine's go.`);
  }

  async function release() {
    const version = (await versionsOf(await theApp())).find((each) => stateOf(each) === "PENDING_DEVELOPER_RELEASE");
    if (!version) throw new Error("No approved version is waiting.");
    await ask("POST", "appStoreVersionReleaseRequests", { type: "appStoreVersionReleaseRequests", relationships: { appStoreVersion: link("appStoreVersions", version.id) } });
    log(`Version ${version.attributes.versionString} is on its way to everyone.`);
  }

  return { fill, submit, release };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [step, number, folder] = process.argv.slice(2);
  try {
    const store = appStore(tokenFrom(process.env));
    if (step === "fill" && /^\d+$/.test(number ?? "") && folder) {
      const { phone, code } = JSON.parse(process.env.STORE_REVIEW || "{}");
      if (!/^\d{10}$/.test(phone ?? "") || !/^\d{6}$/.test(code ?? "")) throw new Error("STORE_REVIEW needs the demo account's phone and code, as JSON.");
      await store.fill(number, folder, { phone, code });
    } else if (step === "submit") await store.submit();
    else if (step === "release") await store.release();
    else throw new Error("Say fill with a build number and a folder of pictures, submit, or release.");
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
