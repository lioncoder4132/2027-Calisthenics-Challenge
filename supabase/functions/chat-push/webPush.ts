// Pure Web Crypto API implementation of Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID).
// Zero external dependencies — runs identically in Deno Edge Runtime and Node.js 20+.

const textEncoder = new TextEncoder();

export function bytesToBase64Url(bytes) {
  let binary = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(str) {
  const clean = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function concatBytes(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hkdfDerive(salt, ikm, info, byteLength) {
  const key = await crypto.subtle.importKey(
    "raw",
    ikm,
    { name: "HKDF" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    byteLength * 8
  );
  return new Uint8Array(bits);
}

/**
 * Generates an extractable ECDSA P-256 VAPID keypair.
 */
export async function generateVapidKeys() {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  const privateJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  return {
    publicKey: bytesToBase64Url(rawPublic),
    privateJwk
  };
}

/**
 * Creates an RFC 8292 VAPID Authorization header using ES256.
 */
export async function createVapidAuthHeader({
  endpoint,
  subject = "mailto:challenge@2027calisthenics.app",
  publicKey,
  privateJwk,
  ttlSeconds = 12 * 3600
}) {
  const origin = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;

  const headerB64 = bytesToBase64Url(textEncoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = bytesToBase64Url(textEncoder.encode(JSON.stringify({ aud: origin, exp, sub: subject })));
  const signingInput = textEncoder.encode(`${headerB64}.${payloadB64}`);

  const privateKey = await crypto.subtle.importKey(
    "jwk",
    privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );

  // WebCrypto ECDSA signature is raw IEEE P1363 (r || s, 64 bytes) — exact ES256 JWS format.
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, signingInput)
  );
  const jwt = `${headerB64}.${payloadB64}.${bytesToBase64Url(sig)}`;
  return `vapid t=${jwt}, k=${publicKey}`;
}

/**
 * Encrypts a UTF-8 Web Push payload according to RFC 8291 (aes128gcm content encoding).
 */
export async function encryptWebPushPayload({
  payloadText,
  userPublicKeyBase64Url,
  userAuthBase64Url,
  salt = null,
  ephemeralKeyPair = null
}) {
  const uaPublicBytes = base64UrlToBytes(userPublicKeyBase64Url);
  const authSecret = base64UrlToBytes(userAuthBase64Url);
  const saltBytes = salt || crypto.getRandomValues(new Uint8Array(16));

  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error("Invalid subscriber p256dh public key");
  }
  if (authSecret.length < 16) {
    throw new Error("Invalid subscriber auth secret");
  }

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    uaPublicBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );

  const asKeys = ephemeralKeyPair || await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );

  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaPublicKey }, asKeys.privateKey, 256)
  );

  const keyInfo = concatBytes(
    textEncoder.encode("WebPush: info\0"),
    uaPublicBytes,
    asPublicBytes
  );
  const ikm = await hkdfDerive(authSecret, ecdhSecret, keyInfo, 32);

  const cek = await hkdfDerive(
    saltBytes,
    ikm,
    textEncoder.encode("Content-Encoding: aes128gcm\0"),
    16
  );
  const nonce = await hkdfDerive(
    saltBytes,
    ikm,
    textEncoder.encode("Content-Encoding: nonce\0"),
    12
  );

  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const plaintext = concatBytes(textEncoder.encode(payloadText), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, plaintext)
  );

  const recordSize = 4096;
  const header = new Uint8Array(86);
  header.set(saltBytes, 0);
  header[16] = (recordSize >>> 24) & 0xff;
  header[17] = (recordSize >>> 16) & 0xff;
  header[18] = (recordSize >>> 8) & 0xff;
  header[19] = recordSize & 0xff;
  header[20] = 65; // idlen = length of uncompressed P-256 public key
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

/**
 * Sends a single encrypted Web Push notification request.
 */
export async function sendWebPush({ subscription, payload, vapid, ttlSeconds = 86400 }) {
  const payloadText = typeof payload === "string" ? payload : JSON.stringify(payload);
  const body = await encryptWebPushPayload({
    payloadText,
    userPublicKeyBase64Url: subscription.p256dh,
    userAuthBase64Url: subscription.auth
  });

  const authorization = await createVapidAuthHeader({
    endpoint: subscription.endpoint,
    subject: vapid.subject || "mailto:challenge@2027calisthenics.app",
    publicKey: vapid.publicKey,
    privateJwk: vapid.privateJwk
  });

  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttlSeconds),
      Urgency: "normal"
    },
    body
  });

  return {
    ok: res.ok,
    status: res.status,
    expired: res.status === 404 || res.status === 410
  };
}
