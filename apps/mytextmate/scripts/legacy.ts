// Reading legacy MyTextMate (the Lazy Texts Firestore), read only, for the move scripts. No Firebase library: the access
// token is signed here with the service account key in ~/secrets.

import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

// A legacy user, as stored in Firestore (only the fields the move reads).
export interface LegacyUser {
  id: string;
  phone?: string;
  name?: string; // the name the student picked in the app, which every legacy text used
  firstName?: string; // the legal first name, copied from the Canvas profile: never texted, only for school reports
  lastName?: string; // legacy split the profile's name at its first space, so a middle name is lost
  email?: string; // the Canvas profile's primary email: never texted, only for school reports
  createTime?: string; // when the Firestore document was made: the student's start date in legacy's report
  updateTime?: string; // its last change: an inactive student's end date in legacy's report
  greeting?: string;
  timeZone?: string;
  runTime?: number; // the daily text's hour, local to timeZone
  skipDaysOfWeek?: number[]; // 0 = Sunday, like ours
  maxDays?: number;
  maxAssignments?: number;
  includeClass?: boolean;
  skipCompleted?: boolean; // hide items ticked in Canvas
  textsPaused?: boolean; // texted STOP
  subscriptionStatus?: string;
  plannerEmpty?: boolean; // already told the list is empty
  skipClasses?: number[];
  skipGroups?: number[];
  skipTypes?: string[];
  skipEvents?: (number | string)[];
  manualAssignments?: { name?: string; date?: string }[];
  canvasDomain?: string; // "https://school.instructure.com", or empty with no Canvas
  canvasToken?: string;
  canvasRefreshToken?: string;
}

// A moved student's row for the school's usage report (see migrations/0038_school_report.sql). Also used once to
// backfill our partner school's students, moved before these columns existed.
export function schoolReport(user: LegacyUser, inactive: boolean) {
  return {
    legalName: [user.firstName, user.lastName].map((part) => part?.trim()).filter(Boolean).join(" ") || null,
    schoolEmail: user.email?.trim() || null,
    signedUpAt: user.createTime ?? null,
    inactiveSince: inactive ? (user.updateTime ?? null) : null,
  };
}

// Every legacy user whose Canvas address is `canvasDomain`, or every legacy user with none given, read only, with the
// Firebase key in ~/secrets.
export async function readLegacy(canvasDomain?: string): Promise<LegacyUser[]> {
  const key = JSON.parse(readFileSync(`${homedir()}/secrets/claude-firebase.json`, "utf8"));
  const token = await googleToken(key);
  const base = `https://firestore.googleapis.com/v1/projects/${key.project_id}/databases/(default)/documents`;
  const users: LegacyUser[] = [];
  for (let after: string | undefined; ; ) {
    const query = {
      from: [{ collectionId: "users" }],
      ...(canvasDomain && { where: { fieldFilter: { field: { fieldPath: "canvasDomain" }, op: "EQUAL", value: { stringValue: canvasDomain } } } }),
      orderBy: [{ field: { fieldPath: "__name__" } }],
      limit: 1000,
      ...(after && { startAt: { values: [{ referenceValue: after }], before: false } }),
    };
    const response = await fetch(`${base}:runQuery`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ structuredQuery: query }) });
    if (!response.ok) throw new Error(`Firestore ${response.status}: ${await response.text()}`);
    type Document = { name: string; fields: Record<string, FirestoreValue>; createTime: string; updateTime: string };
    const rows = ((await response.json()) as { document?: Document }[]).filter((row) => row.document);
    for (const { document } of rows) {
      const { name, fields, createTime, updateTime } = document!;
      users.push({ id: name.split("/").pop()!, ...Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, plain(value)])), createTime, updateTime });
    }
    if (rows.length < 1000) return users;
    after = rows.at(-1)!.document!.name;
  }
}

type FirestoreValue = Record<string, unknown>;

// A Firestore value as plain JSON.
function plain(value: FirestoreValue): unknown {
  const [type, inner] = Object.entries(value)[0] as [string, any];
  if (type === "arrayValue") return (inner.values ?? []).map(plain);
  if (type === "mapValue") return Object.fromEntries(Object.entries(inner.fields ?? {}).map(([field, each]) => [field, plain(each as FirestoreValue)]));
  if (type === "integerValue") return Number(inner);
  if (type === "nullValue") return null;
  return inner;
}

// A Google access token from the service account key, signed here so the move needs no Firebase library.
async function googleToken(key: { client_email: string; private_key: string }): Promise<string> {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const issued = Math.floor(Date.now() / 1000);
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: key.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: issued, exp: issued + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(key.private_key, "base64url");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${unsigned}.${signature}`,
  });
  const { access_token } = (await response.json()) as { access_token?: string };
  if (!access_token) throw new Error(`Google token refused: ${response.status}`);
  return access_token;
}

// KEY=value lines, as in .dev.vars and ~/secrets/*.env.
export function readEnv(path: string): Record<string, string> {
  const lines = existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  return Object.fromEntries(lines.map((line) => line.match(/^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/)).filter((match) => match).map((match) => [match![1], match![2]]));
}

