// Asks Apple whether it takes the App Store Connect key in GitHub's secrets, before a 10-minute build that needs it (#1339).
// It says which part is wrong, never what the part is. It runs in workflows/phone.yml, with KEY, KEY_ID and ISSUER_ID.
import { createPrivateKey, sign } from "node:crypto";

const { KEY = "", KEY_ID = "", ISSUER_ID = "" } = process.env;
const stop = (why) => {
  console.error(`::error::${why}`);
  process.exit(1);
};

if (!/^[A-Z0-9]{10}$/.test(KEY_ID)) stop(`APPLE_KEY_ID isn't a Key ID: 10 capital letters and numbers. ${shape(KEY_ID)}`);
if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ISSUER_ID)) stop(`APPLE_ISSUER_ID isn't an Issuer ID: 36 characters, with 4 dashes. ${shape(ISSUER_ID)}`);
let key;
try {
  key = createPrivateKey(KEY);
} catch {
  stop("APPLE_KEY isn't a whole .p8 file: everything in it, with its first and last lines of dashes.");
}

const encode = (part) => Buffer.from(JSON.stringify(part)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const claims = `${encode({ alg: "ES256", kid: KEY_ID, typ: "JWT" })}.${encode({ iss: ISSUER_ID, iat: now, exp: now + 300, aud: "appstoreconnect-v1" })}`;
const token = `${claims}.${sign("sha256", Buffer.from(claims), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
const ask = async (path) => {
  const response = await fetch(`https://api.appstoreconnect.apple.com/v1/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};

const apps = await ask("apps?filter[bundleId]=com.mytextmate.mytextmate&fields[apps]=bundleId");
if (apps.status === 401) stop("Apple doesn't know this key: the three secrets each look right, but they aren't from the same key, or it's a personal key and not a team one, or it was revoked.");
if (apps.status !== 200) stop(`Apple answered ${apps.status}: ${apps.body.errors?.[0]?.code ?? "no reason"}`);
if (!apps.body.data.length) stop("Apple takes the key, but this account has no app named com.mytextmate.mytextmate.");
const certificates = await ask("certificates?limit=1"); // signing needs these, which only some keys can see
if (certificates.status !== 200) stop(`Apple takes the key, but it can't sign apps (${certificates.status}). It needs Admin access.`);
console.log("Apple takes the key, and it can see the app and sign it.");

function shape(text) {
  return text ? `This one has ${text.length} characters${text === text.trim() ? "" : ", with a space or a new line around it"}.` : "It's empty.";
}
