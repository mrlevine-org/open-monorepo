// The legacy MyTextMate app's accounts (the Lazy Texts Firestore), read only, for the scoop (re-engagement slice 2): the
// old apps are still in the stores and write sign-ups straight to Firestore, where nothing texts them anymore. Read with
// a service account key that has only the Cloud Datastore Viewer role (the Worker secret LEGACY_FIREBASE_KEY, as JSON).

// A legacy sign-up, with only the fields the scoop reads.
export interface AppSignUp {
  id: string;
  createTime: string;
  phone: string;
  timeZone?: string;
  runTime?: number; // the daily text's hour, local to timeZone
  textsPaused?: boolean;
  canvasDomain?: string; // "https://school.instructure.com", or empty with no Canvas
  canvasToken?: string;
  canvasRefreshToken?: string;
  signInOnly?: boolean; // a Firebase sign-in with no Firestore account: never got past the app's sign-in screen
}

const FIELDS = ["phone", "timeZone", "runTime", "textsPaused", "canvasDomain", "canvasToken", "canvasRefreshToken"];

export interface FirebaseKey {
  project_id: string;
  client_email: string;
  private_key: string;
}

// A Google access token for Firestore, signed here with the key (RS256), as Google's service accounts expect.
export async function googleToken(key: FirebaseKey, now: Date): Promise<string> {
  const part = (value: object) => base64url(new TextEncoder().encode(JSON.stringify(value)));
  const issued = Math.floor(now.getTime() / 1000);
  // Firestore, and Firebase's sign-ins (the key's Firebase Authentication Viewer role, added 2026-11-16).
  const scope = "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit";
  const claims = { iss: key.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: issued, exp: issued + 3600 };
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part(claims)}`;
  const der = Uint8Array.from(atob(key.private_key.replace(/-----[^-]+-----|\s/g, "")), (char) => char.charCodeAt(0));
  const signer = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer, new TextEncoder().encode(unsigned)));
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${unsigned}.${base64url(signature)}`,
  });
  const { access_token } = (await response.json()) as { access_token?: string };
  if (!access_token) throw new Error(`Google token refused: ${response.status}`);
  return access_token;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const base = (key: FirebaseKey) => `https://firestore.googleapis.com/v1/projects/${key.project_id}/databases/(default)/documents`;

// How many legacy accounts there are: a count query, billed as about one read per 1,000 accounts, so checking every 5
// minutes costs about 16 reads.
export async function countSignUps(key: FirebaseKey, token: string): Promise<number> {
  const response = await fetch(`${base(key)}:runAggregationQuery`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: "users" }] }, aggregations: [{ alias: "n", count: {} }] } }),
  });
  if (!response.ok) throw new Error(`Firestore count ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const [row] = (await response.json()) as { result?: { aggregateFields?: { n?: { integerValue?: string } } } }[];
  return Number(row?.result?.aggregateFields?.n?.integerValue ?? NaN);
}

// Every legacy account made after `after`, with only the fields the scoop reads. Firestore can't search by when a
// document was made, so this reads every account (about 16,000 reads, about $0.01), which the scoop does only when the
// count goes up and once a day.
export async function listSignUpsAfter(key: FirebaseKey, token: string, after: string): Promise<AppSignUp[]> {
  const found: AppSignUp[] = [];
  for (let last: string | undefined; ; ) {
    const query = {
      from: [{ collectionId: "users" }],
      select: { fields: FIELDS.map((fieldPath) => ({ fieldPath })) },
      orderBy: [{ field: { fieldPath: "__name__" } }],
      limit: 1000,
      ...(last && { startAt: { values: [{ referenceValue: last }], before: false } }),
    };
    const response = await fetch(`${base(key)}:runQuery`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ structuredQuery: query }) });
    if (!response.ok) throw new Error(`Firestore ${response.status}: ${(await response.text()).slice(0, 200)}`);
    type Document = { name: string; fields?: Record<string, Record<string, unknown>>; createTime: string };
    const rows = ((await response.json()) as { document?: Document }[]).filter((row) => row.document);
    for (const { document } of rows) {
      if (document!.createTime <= after) continue;
      const fields = Object.fromEntries(Object.entries(document!.fields ?? {}).map(([field, value]) => [field, plain(value)]));
      found.push({ ...fields, id: document!.name.split("/").pop()!, createTime: document!.createTime, phone: String(fields.phone ?? "").trim() } as AppSignUp);
    }
    if (rows.length < 1000) return found;
    last = rows.at(-1)!.document!.name;
  }
}

// Every Firebase sign-in made after `after` (UTC ISO), newest first. Since legacy's functions were removed (2026-11-13),
// an app sign-up makes only a sign-in, with no Firestore account (re-engagement slice 5). One request for the newest
// 100, which is far more than a day brings.
export async function listSignInsAfter(key: FirebaseKey, token: string, after: string): Promise<AppSignUp[]> {
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${key.project_id}/accounts:query`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ returnUserInfo: true, limit: "100", sortBy: "CREATED_AT", order: "DESC" }),
  });
  if (!response.ok) throw new Error(`Firebase sign-ins ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const { userInfo = [] } = (await response.json()) as { userInfo?: { localId: string; createdAt: string; phoneNumber?: string }[] };
  const since = Date.parse(after);
  return userInfo
    .filter((user) => Number(user.createdAt) > since)
    .map((user) => ({ id: user.localId, createTime: new Date(Number(user.createdAt)).toISOString(), phone: (user.phoneNumber ?? "").trim(), signInOnly: true }));
}

// A Firestore value as plain JSON (only the kinds the fields above use).
function plain(value: Record<string, unknown>): unknown {
  const [type, inner] = Object.entries(value)[0] as [string, unknown];
  if (type === "integerValue") return Number(inner);
  if (type === "nullValue") return null;
  return inner;
}
