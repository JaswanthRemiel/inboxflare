// Pure helpers. No bindings, so `node --test` runs them directly.

export type Person = { name: string; email: string };
export type Mode = "inbox" | "forward" | "both" | "paused";
export const MODES: Mode[] = ["inbox", "forward", "both", "paused"];

/** The accent colours the owner can choose from. Their values are in styles.css. */
export const COLOURS = ["blue", "green", "teal", "purple", "pink", "red", "graphite"];

/** Services that can write summaries and drafts. All but Anthropic speak OpenAI's chat format, so one piece of code serves them. */
export const SERVICES = {
  anthropic: { name: "Claude, by Anthropic", company: "Anthropic", url: "", keys: "https://platform.claude.com/settings/keys", rules: "Anthropic keeps it for up to 30 days." },
  openai: { name: "OpenAI", company: "OpenAI", url: "https://api.openai.com/v1", keys: "https://platform.openai.com/api-keys", rules: "OpenAI usually keeps it for up to 30 days." },
  google: { name: "Google Gemini", company: "Google", url: "https://generativelanguage.googleapis.com/v1beta/openai", keys: "https://aistudio.google.com/apikey", rules: "With a free key, people at Google may read it and use it to improve their products. With a paid one they don't use it for that." },
  openrouter: { name: "OpenRouter", company: "OpenRouter", url: "https://openrouter.ai/api/v1", keys: "https://openrouter.ai/settings/keys", rules: "OpenRouter passes it to a company that runs the model you choose. Both have their own rules for keeping it." },
  other: { name: "Another service", company: "the service you enter", url: "", keys: "", rules: "How long it is kept depends on that service." },
};
export type Service = keyof typeof SERVICES;

export const isEmail = (s: string) => s.length <= 254 && /^[^\s@<>()",;:\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s);
/** The part before the @ of an address we create. '*' is the catch-all. */
export const isLocalPart = (s: string) => s === "*" || (s.length <= 64 && /^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/.test(s));

export const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);

/** Which stored addresses could own mail to `to`, best match first: exact, without +tag, catch-all. */
export function candidates(to: string): string[] {
  const domain = domainOf(to);
  const local = to.slice(0, -domain.length - 1);
  return [...new Set([to, `${local.split("+")[0]}@${domain}`, `*@${domain}`])];
}

/** The lowest number below `size` that appears least in `used`. */
export function leastUsed(used: number[], size: number): number {
  const counts = Array.from({ length: size }, (_, i) => used.filter((u) => u === i).length);
  return counts.indexOf(Math.min(...counts));
}

export const stripId = (id = "") => id.trim().replace(/^<|>$/g, "");

export function parseIds(...headers: (string | undefined)[]): string[] {
  const ids = headers.flatMap((h) => [...(h ?? "").matchAll(/<([^<>\s]+)>/g)].map((m) => m[1]!));
  return [...new Set(ids)];
}

/** In-Reply-To and References for a reply. Drops ids from the middle when a long thread would pass the header limit. */
export function replyHeaders(parentId: string, parentRefs: string[]): Record<string, string> {
  const refs = [...parentRefs.filter((r) => r !== parentId), parentId];
  while (refs.length > 2 && refs.reduce((n, r) => n + r.length + 3, 0) > 1900) refs.splice(1, 1);
  return { "In-Reply-To": `<${parentId}>`, References: refs.map((r) => `<${r}>`).join(" ") };
}

export function snippet(text: string): string {
  return text
    .split("\n")
    .filter((l) => !l.startsWith(">"))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

/** Readable text from HTML, for search and previews only. The result is never rendered as HTML. */
export function textFromHtml(html: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return html
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\b[^>]*>|<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, dec, hex, name) => {
      const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : 0;
      if (code) return code <= 0x10ffff ? String.fromCodePoint(code) : "";
      return entities[String(name).toLowerCase()] ?? all;
    })
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .trim();
}

/** The plain part of mail written in the editor: list items, link targets and the quoted message stay readable. */
export function textFromEditor(html: string): string {
  const start = html.search(/<blockquote\b/i);
  const own = textFromHtml(
    (start < 0 ? html : html.slice(0, start))
      .replace(/<li\b[^>]*>/gi, "- ")
      .replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => (label.includes(href) ? label : `${label} (${href})`)),
  );
  if (start < 0) return own;
  const quote = textFromHtml(html.slice(start)).split("\n").map((l) => (l.startsWith(">") ? `>${l}` : `> ${l}`));
  return `${own}\n${quote.join("\n")}`;
}

export const hasRemoteImages = (html: string) => /(\bsrc|\bbackground|\bsrcset)\s*=\s*["']?\s*(https?:)?\/\/|url\(\s*["']?\s*(https?:)?\/\//i.test(html);

/** Words become quoted prefix terms, so nothing typed can reach FTS5 as syntax. */
export const searchQuery = (q: string) =>
  (q.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 12).map((w) => `"${w}"*`).join(" ");

/** Only the header Cloudflare's own mail server wrote counts; senders can add their own. */
export function failsDmarc(headers: { key: string; value: string }[]): boolean {
  const own = headers.find((h) => h.key === "authentication-results" && /^\s*mx\.cloudflare\.net\b/i.test(h.value));
  return !!own && /\bdmarc=fail\b/i.test(own.value);
}

export function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  let s = "";
  for (const b of bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export const fromBase64Url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
