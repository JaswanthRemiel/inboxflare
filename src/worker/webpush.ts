// Web Push without a library: RFC 8291 (encryption) and RFC 8292 (VAPID).
import { fromBase64Url, toBase64Url } from "./lib.ts";

type Bytes = Uint8Array<ArrayBuffer>;
export type Device = { endpoint: string; p256dh: string; auth: string };

const EC = { name: "ECDH", namedCurve: "P-256" };
const utf8 = (s: string): Bytes => new TextEncoder().encode(s);
const join = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};

async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

export async function encrypt(
  message: string,
  device: Pick<Device, "p256dh" | "auth">,
  salt: Bytes = crypto.getRandomValues(new Uint8Array(16)),
  keys?: CryptoKeyPair,
): Promise<Bytes> {
  const own = keys ?? ((await crypto.subtle.generateKey(EC, true, ["deriveBits"])) as CryptoKeyPair);
  const theirs = fromBase64Url(device.p256dh);
  const ours = new Uint8Array((await crypto.subtle.exportKey("raw", own.publicKey)) as ArrayBuffer);
  const publicKey = await crypto.subtle.importKey("raw", theirs, EC, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: publicKey } as unknown as Parameters<SubtleCrypto["deriveBits"]>[0], own.privateKey, 256));
  const secret = await hkdf(fromBase64Url(device.auth), shared, join(utf8("WebPush: info\0"), theirs, ours), 32);
  const [key, iv] = await Promise.all([
    hkdf(salt, secret, utf8("Content-Encoding: aes128gcm\0"), 16),
    hkdf(salt, secret, utf8("Content-Encoding: nonce\0"), 12),
  ]);
  const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, join(utf8(message), Uint8Array.of(2)));
  return join(salt, Uint8Array.of(0, 0, 16, 0, ours.length), ours, new Uint8Array(body)); // record size 4096
}

export async function createVapidKeys() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  return {
    publicKey: toBase64Url((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer),
    privateKey: (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey,
  };
}

export async function vapidHeader(keys: Awaited<ReturnType<typeof createVapidKeys>>, endpoint: string, subject: string) {
  const part = (o: object) => toBase64Url(utf8(JSON.stringify(o)));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp, sub: subject })}`;
  const key = await crypto.subtle.importKey("jwk", keys.privateKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(unsigned));
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${keys.publicKey}`;
}

/** Only real push services, so a stored endpoint can't make the Worker call anything else. */
export function isPushEndpoint(url: string) {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(hostname);
}
