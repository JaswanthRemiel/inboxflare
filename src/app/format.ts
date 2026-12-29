export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function shortDate(at: number, now = new Date()) {
  const d = new Date(at);
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return "Yesterday";
  if (now.getTime() - at < 6 * 86_400_000) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
export const longDate = (at: number) => new Date(at).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
export const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** "Priya <p@x.com>, sam@x.com" to plain addresses. Anything odd is kept, so the server can name it. */
export const parseRecipients = (s: string) =>
  s.split(/[,;\n]+/).map((part) => (/<([^>]*)>/.exec(part)?.[1] ?? part).trim()).filter(Boolean);

export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
