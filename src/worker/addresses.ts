import { Hono } from "hono";
import { type App, fail, requireOwner } from "./auth.ts";
import * as cf from "./cloudflare.ts";
import { domainOf, isEmail, isLocalPart, leastUsed, type Mode, MODES } from "./lib.ts";
import { allow } from "./team.ts";

type Row = { id: string; email: string; zone_id: string; mode: Mode; forward_to: string | null; original_rule: string | null };
type Input = { zoneId?: string; local?: string; mode?: Mode; forwardTo?: string; takeOver?: boolean; people?: string[] };

export const addresses = new Hono<App>();

/** The owner sees every address, to manage them. Anyone else sees the ones they can read. */
addresses.get("/", async (c) => {
  const user = c.get("user");
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.email, a.zone_id AS zoneId, a.mode, a.colour, a.forward_to AS forwardTo, a.original_rule IS NOT NULL AS replaced,
       (SELECT COUNT(*) FROM threads t JOIN messages m ON m.thread_id = t.id WHERE t.box = a.email AND t.last_at > ?1 AND m.direction = 'in' AND m.created_at > ?1) AS recent,
       (SELECT MAX(last_at) FROM threads t WHERE t.box = a.email) AS lastAt,
       (SELECT COUNT(*) FROM threads t WHERE t.box = a.email AND t.folder = 'inbox' AND t.unread = 1) AS unread,
       (SELECT json_group_array(p.user_id) FROM address_people p WHERE p.address_id = a.id) AS people
     FROM addresses a WHERE ?2 OR EXISTS (SELECT 1 FROM address_people p WHERE p.address_id = a.id AND p.user_id = ?3) ORDER BY a.email LIKE '*@%', a.email`,
  )
    .bind(Date.now() - 30 * 86_400_000, Number(user.owner), user.id)
    .all<{ people: string }>();
  return c.json(
    results.map((a) => {
      const people: string[] = JSON.parse(a.people);
      return { ...a, mine: people.includes(user.id), people: user.owner ? people : [] };
    }),
  );
});

addresses.use(requireOwner);

/** Live view of Cloudflare: each domain, whether it can receive and send, and every rule Inboxflare does not own. */
addresses.get("/domains", async (c) => {
  const [zones, { results }] = await Promise.all([cf.listZones(c.env), c.env.DB.prepare("SELECT email FROM addresses").all<{ email: string }>()]);
  const known = new Set(results.map((r) => r.email));
  const domains = await Promise.all(
    zones.map(async (zone) => {
      const base = { id: zone.id, name: zone.name };
      try {
        // Sending is a separate permission; a token without it should not hide the domain.
        const [receiving, sending] = await Promise.all([cf.routingEnabled(c.env, zone.id), cf.sendingEnabled(c.env, zone).catch(() => null)]);
        if (!receiving) return { ...base, receiving, sending, elsewhere: [], broken: [] };
        const rules = await cf.listRules(c.env, zone.id);
        const here = new Set<string>();
        const elsewhere: { email: string; to: string }[] = [];
        for (const rule of rules) {
          const email = cf.ruleAddress(rule, zone.name);
          if (!email || !rule.enabled) continue;
          if (cf.isOurs(c.env, rule)) here.add(email);
          else {
            const action = rule.actions[0];
            elsewhere.push({ email, to: action?.type === "forward" ? (action.value ?? []).join(", ") : action?.type === "worker" ? `Worker ${action.value?.[0]}` : "Dropped" });
          }
        }
        return {
          ...base, receiving, sending,
          elsewhere: elsewhere.filter((r) => !known.has(r.email)),
          broken: [...known].filter((email) => domainOf(email) === zone.name && !here.has(email)),
        };
      } catch (error) {
        return { ...base, receiving: false, sending: null, elsewhere: [], broken: [], error: (error as Error).message };
      }
    }),
  );
  return c.json(domains);
});

addresses.post("/domains/:id/:part{receiving|sending}", async (c) => {
  const zone = await cf.getZone(c.env, c.req.param("id"));
  if (c.req.param("part") === "receiving") await cf.enableRouting(c.env, zone);
  else await cf.enableSending(c.env, zone);
  return c.body(null, 204);
});

addresses.get("/destinations", async (c) => {
  const accounts = [...new Set((await cf.listZones(c.env)).map((z) => z.account.id))];
  const lists = await Promise.all(accounts.map((id) => cf.listDestinations(c.env, id)));
  return c.json(lists.flat().map((d) => ({ email: d.email, verified: !!d.verified })));
});

/** Cloudflare only forwards to addresses whose owner clicked its confirmation email. */
async function checkForward(env: Env, zoneId: string, mode: Mode, to?: string) {
  if (mode !== "forward" && mode !== "both") return null;
  const email = (to ?? "").trim().toLowerCase();
  if (!isEmail(email)) throw fail(400, "Enter the address to forward to");
  const { account } = await cf.getZone(env, zoneId);
  const known = (await cf.listDestinations(env, account.id)).find((d) => d.email.toLowerCase() === email);
  if (known?.verified) return email;
  if (!known) await cf.addDestination(env, account.id, email);
  throw fail(409, `Cloudflare sent a confirmation link to ${email}. Open it, then save again`);
}

/** Who reads an address, replaced as a whole. */
async function setPeople(env: Env, id: string, people: unknown) {
  const known = new Set((await env.DB.prepare("SELECT id FROM users").all<{ id: string }>()).results.map((u) => u.id));
  const chosen = Array.isArray(people) ? [...new Set(people)].filter((p) => known.has(p)) : [];
  if (!chosen.length) throw fail(400, "Choose at least one person to read this address");
  await env.DB.batch([env.DB.prepare("DELETE FROM address_people WHERE address_id = ?").bind(id), ...chosen.map((p) => allow(env, id, p))]);
}

addresses.post("/", async (c) => {
  const body = await c.req.json<Input>();
  const local = String(body.local ?? "").trim().toLowerCase();
  const mode = body.mode ?? "inbox";
  if (!isLocalPart(local)) throw fail(400, "Use letters, numbers, dots, dashes and underscores");
  if (!MODES.includes(mode)) throw fail(400, "Choose what happens to the mail");
  const zone = await cf.getZone(c.env, String(body.zoneId));
  const email = `${local}@${zone.name}`;
  const forwardTo = await checkForward(c.env, zone.id, mode, body.forwardTo);

  // The row goes first: from the moment the rule points here, the Worker must know the address or it would bounce mail.
  const id = crypto.randomUUID();
  const used = (await c.env.DB.prepare("SELECT colour FROM addresses").all<{ colour: number }>()).results.map((r) => r.colour);
  const added = await c.env.DB.prepare(
    "INSERT INTO addresses (id, email, zone_id, mode, forward_to, colour, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
  )
    .bind(id, email, zone.id, mode, forwardTo, leastUsed(used, 8), Date.now())
    .run();
  if (!added.meta.changes) throw fail(409, `${email} is already here`);
  try {
    await setPeople(c.env, id, body.people ?? [c.get("user").id]);
    const replaced = await cf.pointHere(c.env, zone.id, email, body.takeOver === true);
    if (replaced) await c.env.DB.prepare("UPDATE addresses SET original_rule = ? WHERE id = ?").bind(JSON.stringify(replaced), id).run();
  } catch (error) {
    await c.env.DB.prepare("DELETE FROM addresses WHERE id = ?").bind(id).run();
    throw error;
  }
  return c.json({ id, email }, 201);
});

async function find(env: Env, id: string) {
  const row = await env.DB.prepare("SELECT * FROM addresses WHERE id = ?").bind(id).first<Row>();
  if (!row) throw fail(404, "That address no longer exists");
  return row;
}

addresses.patch("/:id", async (c) => {
  const row = await find(c.env, c.req.param("id"));
  const body = await c.req.json<Input>();
  if (!body.mode || !MODES.includes(body.mode)) throw fail(400, "Choose what happens to the mail");
  const forwardTo = await checkForward(c.env, row.zone_id, body.mode, body.forwardTo);
  if (body.people) await setPeople(c.env, row.id, body.people);
  await c.env.DB.prepare("UPDATE addresses SET mode = ?, forward_to = ? WHERE id = ?").bind(body.mode, forwardTo, row.id).run();
  return c.body(null, 204);
});

/** Points a rule back here after someone changed or removed it at Cloudflare. */
addresses.post("/:id/repair", async (c) => {
  const row = await find(c.env, c.req.param("id"));
  const replaced = await cf.pointHere(c.env, row.zone_id, row.email, true);
  if (replaced && !row.original_rule) await c.env.DB.prepare("UPDATE addresses SET original_rule = ? WHERE id = ?").bind(JSON.stringify(replaced), row.id).run();
  return c.body(null, 204);
});

/** Stored mail stays. If the address replaced a Cloudflare forward, that forward comes back. */
addresses.delete("/:id", async (c) => {
  const row = await find(c.env, c.req.param("id"));
  await cf.release(c.env, row.zone_id, row.email, row.original_rule ? JSON.parse(row.original_rule) : null);
  await c.env.DB.prepare("DELETE FROM addresses WHERE id = ?").bind(row.id).run();
  return c.body(null, 204);
});
