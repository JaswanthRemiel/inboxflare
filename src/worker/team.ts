import { type Context, Hono } from "hono";
import { type App, checkUsername, fail, hashToken, newToken, requireOwner } from "./auth.ts";

const WEEK = 7 * 86_400_000;

/** Adds people to the statement that decides who reads an address. Unknown ids are ignored. */
export const allow = (env: Env, addressId: string, userId: string) =>
  env.DB.prepare("INSERT OR IGNORE INTO address_people (address_id, user_id) SELECT a.id, u.id FROM addresses a, users u WHERE a.id = ? AND u.id = ?").bind(addressId, userId);

export const team = new Hono<App>();
team.use(requireOwner);

team.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.name, u.username, u.owner, u.password IS NULL AS waiting,
       (SELECT json_group_array(a.email) FROM address_people p JOIN addresses a ON a.id = p.address_id WHERE p.user_id = u.id) AS addresses
     FROM users u ORDER BY u.owner DESC, u.name`,
  ).all<{ addresses: string }>();
  return c.json(results.map((u) => ({ ...u, addresses: JSON.parse(u.addresses) })));
});

/** The token travels after the #, so it never reaches a server log. Only its hash is stored. */
async function link(c: Context<App>, userId: string) {
  const token = newToken();
  await c.env.DB.prepare("INSERT OR REPLACE INTO invites (user_id, token, expires_at) VALUES (?, ?, ?)").bind(userId, await hashToken(token), Date.now() + WEEK).run();
  return c.json({ link: `${new URL(c.req.url).origin}/join#${token}` }, 201);
}

team.post("/", async (c) => {
  const body = await c.req.json<{ name?: string; username?: string; addresses?: string[] }>();
  const name = String(body.name ?? "").trim().slice(0, 100);
  if (!name) throw fail(400, "Enter their name");
  const username = checkUsername(body.username);
  const id = crypto.randomUUID();
  const added = await c.env.DB.prepare("INSERT INTO users (id, username, name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(id, username, name, Date.now()).run();
  if (!added.meta.changes) throw fail(409, `Someone already uses the username ${username}`);
  const addresses = Array.isArray(body.addresses) ? body.addresses.map(String) : [];
  if (addresses.length) await c.env.DB.batch(addresses.map((a) => allow(c.env, a, id)));
  return link(c, id);
});

/** A link to choose a new password. The old one keeps working until the link is used. */
team.post("/:id/link", async (c) => {
  const user = await c.env.DB.prepare("SELECT id FROM users WHERE id = ? AND owner = 0").bind(c.req.param("id")).first<{ id: string }>();
  if (!user) throw fail(404, "That person is no longer here");
  return link(c, user.id);
});

/** Their mail stays. An address nobody else reads goes to the owner, so its mail is not lost from sight. */
team.delete("/:id", async (c) => {
  const [gone] = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM users WHERE id = ? AND owner = 0").bind(c.req.param("id")),
    c.env.DB.prepare("INSERT INTO address_people (address_id, user_id) SELECT a.id, ? FROM addresses a WHERE NOT EXISTS (SELECT 1 FROM address_people p WHERE p.address_id = a.id)").bind(c.get("user").id),
  ]);
  if (!gone!.meta.changes) throw fail(404, "That person is no longer here");
  return c.body(null, 204);
});
