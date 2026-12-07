// Copied from the old app (src/core/crypto.ts), so the copied tokens open with the same key. Only change: importKey's
// return type is inferred, since Node's and the Workers' types name CryptoKey differently.
// Secrets a database row has to keep, like a student's Canvas tokens, are encrypted with AES-GCM under a key that only
// the Worker has (the CONNECTIONS_KEY secret: 32 random bytes, base64). Each value gets its own random IV, and the
// stored form is "v1:<iv>:<ciphertext>", so the scheme can change later without guessing.

async function importKey(keyBase64: string) {
  const raw = Uint8Array.from(atob(keyBase64), (char) => char.charCodeAt(0));
  if (raw.length !== 32) throw new Error("CONNECTIONS_KEY must be 32 bytes, base64");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

export async function encrypt(keyBase64: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await importKey(keyBase64), new TextEncoder().encode(text));
  return `v1:${toBase64(iv)}:${toBase64(new Uint8Array(sealed))}`;
}

export async function decrypt(keyBase64: string, value: string): Promise<string> {
  const [version, iv, sealed] = value.split(":");
  if (version !== "v1" || !iv || !sealed) throw new Error("not an encrypted value");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, await importKey(keyBase64), fromBase64(sealed));
  return new TextDecoder().decode(plain);
}
