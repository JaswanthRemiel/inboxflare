import { fail } from "./auth.ts";
import { domainOf } from "./lib.ts";
import { getSecret } from "./secrets.ts";

export type Rule = {
  id: string;
  name?: string;
  enabled: boolean;
  priority?: number;
  matchers: { type: string; field?: string; value?: string }[];
  actions: { type: string; value?: string[] }[];
};
export type Zone = { id: string; name: string; account: { id: string } };

async function call<T>(env: Env, path: string, method = "GET", body?: unknown, given?: string): Promise<{ result: T; pages: number }> {
  const token = given ?? (await getSecret(env, "cloudflare"));
  if (!token) throw fail(503, "Connect Cloudflare first");
  let res: Response;
  try {
    res = await fetch(env.CF_API + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw fail(502, "Cloudflare did not answer. Try again in a moment");
  }
  const data = await res.json<{ success: boolean; result: T; errors?: { message: string }[]; result_info?: { total_pages?: number } }>().catch(() => null);
  if (!data?.success) {
    if (res.status === 401 || res.status === 403) throw fail(502, "Cloudflare refused the API token. Check that it covers this domain and has every permission in the list");
    throw fail(502, `Cloudflare: ${data?.errors?.[0]?.message ?? `error ${res.status}`}`);
  }
  return { result: data.result, pages: data.result_info?.total_pages ?? 1 };
}

async function all<T>(env: Env, path: string): Promise<T[]> {
  const get = (page: number) => call<T[]>(env, `${path}${path.includes("?") ? "&" : "?"}per_page=50&page=${page}`);
  const first = await get(1);
  const rest = await Promise.all(Array.from({ length: Math.max(0, first.pages - 1) }, (_, i) => get(i + 2)));
  return [first, ...rest].flatMap((r) => r.result ?? []);
}

/** Refuses a token that Cloudflare rejects or that covers no domain, before it is saved. */
export async function checkToken(env: Env, token: string) {
  const { result } = await call<Zone[]>(env, "/zones?status=active&per_page=1", "GET", undefined, token);
  if (!result.length) throw fail(400, "That token does not cover any active domain. Edit it at Cloudflare and add your domains");
}
export const listZones = (env: Env) => all<Zone>(env, "/zones?status=active");
export const getZone = async (env: Env, id: string) => (await call<Zone>(env, `/zones/${encodeURIComponent(id)}`)).result;
export const listDestinations = (env: Env, account: string) =>
  all<{ email: string; verified: string | null }>(env, `/accounts/${account}/email/routing/addresses`);
export const addDestination = (env: Env, account: string, email: string) =>
  call(env, `/accounts/${account}/email/routing/addresses`, "POST", { email });

export const routingEnabled = async (env: Env, zone: string) =>
  (await call<{ enabled: boolean }>(env, `/zones/${zone}/email/routing`)).result.enabled;

/** Turning routing on adds MX records, so it is refused while another mail provider still owns them. */
export async function enableRouting(env: Env, zone: Zone) {
  const mx = await all<{ name: string; content: string }>(env, `/zones/${zone.id}/dns_records?type=MX`);
  const other = mx.find((r) => r.name === zone.name && !r.content.endsWith(".mx.cloudflare.net"));
  if (other) throw fail(409, `${zone.name} already receives mail through ${other.content}. Remove that MX record at Cloudflare first; mail to the old provider stops when you do`);
  await call(env, `/zones/${zone.id}/email/routing/dns`, "POST", {});
}

export const sendingEnabled = async (env: Env, zone: Zone) =>
  (await all<{ name: string; enabled: boolean }>(env, `/zones/${zone.id}/email/sending/subdomains`)).some((s) => s.name === zone.name && s.enabled);
export const enableSending = (env: Env, zone: Zone) => call(env, `/zones/${zone.id}/email/sending/subdomains`, "POST", { name: zone.name });

// ---------- Routing rules ----------

/** The address a rule matches ('*@domain' for the catch-all), or null for rules we don't understand and never touch. */
export function ruleAddress(rule: Rule, domain: string): string | null {
  if (rule.matchers.length !== 1) return null;
  const m = rule.matchers[0]!;
  if (m.type === "all") return `*@${domain}`;
  return m.type === "literal" && m.field === "to" && m.value ? m.value.toLowerCase() : null;
}
export const isOurs = (env: Env, rule: Rule) => rule.actions.some((a) => a.type === "worker" && a.value?.includes(env.WORKER_NAME));

export async function listRules(env: Env, zone: string): Promise<Rule[]> {
  const [rules, catchAll] = await Promise.all([
    all<Rule>(env, `/zones/${zone}/email/routing/rules`),
    call<Rule>(env, `/zones/${zone}/email/routing/rules/catch_all`),
  ]);
  return [...rules.filter((r) => !r.matchers.some((m) => m.type === "all")), catchAll.result];
}

const rulePath = (zone: string, rule: Rule) =>
  `/zones/${zone}/email/routing/rules/${rule.matchers.some((m) => m.type === "all") ? "catch_all" : rule.id}`;
const writable = ({ name, enabled, priority, matchers, actions }: Rule) => ({ name, enabled, priority, matchers, actions });

/**
 * Points an address at this Worker. Returns the rule that was replaced, or null when there was none.
 * A rule that belongs to something else is only replaced when `takeOver` is set.
 */
export async function pointHere(env: Env, zone: string, email: string, takeOver: boolean): Promise<Rule | null> {
  const domain = domainOf(email);
  const existing = (await listRules(env, zone)).find((r) => ruleAddress(r, domain) === email);
  if (existing && existing.enabled && isOurs(env, existing)) return null;
  const isCatchAll = email.startsWith("*@");
  const inUse = existing && existing.enabled && !isOurs(env, existing);
  if (inUse && !takeOver) throw fail(409, `Cloudflare already routes ${email} somewhere else. Move it instead of adding it`);
  const rule = {
    name: `Inboxflare: ${email}`,
    enabled: true,
    matchers: isCatchAll ? [{ type: "all" }] : [{ type: "literal", field: "to", value: email }],
    actions: [{ type: "worker", value: [env.WORKER_NAME] }],
  };
  if (existing) await call(env, rulePath(zone, existing), "PUT", { ...rule, priority: existing.priority });
  else await call(env, `/zones/${zone}/email/routing/rules`, "POST", rule);
  return existing && !isOurs(env, existing) ? existing : null;
}

/** Undoes pointHere: puts the replaced rule back, or removes ours. A rule someone changed since is left alone. */
export async function release(env: Env, zone: string, email: string, original: Rule | null) {
  const current = (await listRules(env, zone)).find((r) => ruleAddress(r, domainOf(email)) === email);
  if (current && !isOurs(env, current)) return;
  if (original) {
    if (current) await call(env, rulePath(zone, current), "PUT", writable(original));
    else await call(env, `/zones/${zone}/email/routing/rules`, "POST", writable(original));
  } else if (current && email.startsWith("*@")) {
    await call(env, rulePath(zone, current), "PUT", { enabled: false, matchers: [{ type: "all" }], actions: [{ type: "drop" }] });
  } else if (current) await call(env, rulePath(zone, current), "DELETE");
}
