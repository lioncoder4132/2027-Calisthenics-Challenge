import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  concatBytes,
  createVapidAuthHeader,
  encryptWebPushPayload,
  generateVapidKeys
} from "../supabase/functions/chat-push/webPush.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey("raw", ikm, { name: "HKDF" }, false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, len * 8));
}

describe("Web Push RFC 8291 & RFC 8292 pure WebCrypto module", () => {
  it("generates valid P-256 VAPID keys and signs verifiable ES256 JWT header", async () => {
    const vapid = await generateVapidKeys();
    const rawPub = base64UrlToBytes(vapid.publicKey);
    assert.equal(rawPub.length, 65);
    assert.equal(rawPub[0], 0x04);

    const authHeader = await createVapidAuthHeader({
      endpoint: "https://fcm.googleapis.com/fcm/send/test-endpoint",
      subject: "mailto:test@example.com",
      publicKey: vapid.publicKey,
      privateJwk: vapid.privateJwk
    });

    assert.match(authHeader, /^vapid t=[^,]+, k=/);
    const jwtPart = authHeader.slice("vapid t=".length, authHeader.indexOf(", k="));
    const [h, p, s] = jwtPart.split(".");
    const claims = JSON.parse(decoder.decode(base64UrlToBytes(p)));
    assert.equal(claims.aud, "https://fcm.googleapis.com");
    assert.equal(claims.sub, "mailto:test@example.com");

    const pubKey = await crypto.subtle.importKey(
      "raw",
      rawPub,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pubKey,
      base64UrlToBytes(s),
      encoder.encode(`${h}.${p}`)
    );
    assert.equal(valid, true);
  });

  it("encrypts payload using RFC 8291 aes128gcm and round-trip decrypts cleanly", async () => {
    const uaKeys = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"]
    );
    const uaPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", uaKeys.publicKey));
    const authSecret = crypto.getRandomValues(new Uint8Array(16));
    const original = JSON.stringify({ title: "Alex replied to you", body: "Crushing those pull-ups!" });

    const encrypted = await encryptWebPushPayload({
      payloadText: original,
      userPublicKeyBase64Url: bytesToBase64Url(uaPubRaw),
      userAuthBase64Url: bytesToBase64Url(authSecret)
    });

    // Verify 86-byte aes128gcm header
    assert.ok(encrypted.length > 86 + 16);
    const salt = encrypted.slice(0, 16);
    const rs = (encrypted[16] << 24) | (encrypted[17] << 16) | (encrypted[18] << 8) | encrypted[19];
    assert.equal(rs, 4096);
    const idlen = encrypted[20];
    assert.equal(idlen, 65);
    const asPubRaw = encrypted.slice(21, 86);
    const ciphertext = encrypted.slice(86);

    // Decrypt as the browser push service / user agent would
    const asPubKey = await crypto.subtle.importKey("raw", asPubRaw, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const sharedSecret = new Uint8Array(
      await crypto.subtle.deriveBits({ name: "ECDH", public: asPubKey }, uaKeys.privateKey, 256)
    );
    const ikm = await hkdf(
      authSecret,
      sharedSecret,
      concatBytes(encoder.encode("WebPush: info\0"), uaPubRaw, asPubRaw),
      32
    );
    const cek = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);
    const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["decrypt"]);
    const decryptedPadded = new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, ciphertext)
    );
    assert.equal(decryptedPadded[decryptedPadded.length - 1], 0x02);
    const decryptedText = decoder.decode(decryptedPadded.slice(0, -1));
    assert.equal(decryptedText, original);
  });
});
