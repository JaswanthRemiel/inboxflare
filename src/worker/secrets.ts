import { fromBase64Url, toBase64Url } from "./lib.ts";

type Name = "cloudflare" | "ai";
const bytes = (s: string) => new TextEncoder().encode(s);

/** Keys typed into the app are stored encrypted. The database alone can't reveal them: that also takes the SETUP_KEY secret. */
async function sealer(env: Env) {
  const base = await crypto.subtle.importKey("raw", bytes(env.SETUP_KEY), "HKDF", false, ["deriveKey"]);
  const how = { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: bytes("inboxflare secrets") };
  return crypto.subtle.deriveKey(how, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function putSecret(env: Env, name: Name, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bytes(name) }, await sealer(env), bytes(value));
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").bind(`secret:${name}`, `${toBase64Url(iv)}.${toBase64Url(sealed)}`).run();
}

/** Null when it was never saved, or when SETUP_KEY changed since: then it has to be entered again. */
export async function getSecret(env: Env, name: Name): Promise<string | null> {
  const stored = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(`secret:${name}`).first<string>("value");
  if (!stored) return null;
  const [iv = "", sealed = ""] = stored.split(".");
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64Url(iv), additionalData: bytes(name) }, await sealer(env), fromBase64Url(sealed)));
  } catch {
    return null;
  }
}

export const dropSecret = (env: Env, name: Name) => env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(`secret:${name}`).run();
