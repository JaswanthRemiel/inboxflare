import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { addresses } from "./addresses.ts";
import { ai, credit, getAi } from "./ai.ts";
import { type App, checkNewPassword, checkUsername, fail, fits, hashPassword, hashToken, limitLogins, login, logout, requireUser, same, startSession } from "./auth.ts";
import { mail } from "./mail.ts";
import { notify } from "./push.ts";
import { createVapidKeys, isPushEndpoint } from "./webpush.ts";
import { receive } from "./receive.ts";
import { getSecret } from "./secrets.ts";
import { getBrand, manifest, settings } from "./settings.ts";
import { unreadCount } from "./store.ts";
import { team } from "./team.ts";

const app = new Hono<App>().basePath("/api");

app.use(async (c, next) => {
  // Browsers always send Origin with a write, so another site can't act through a signed-in tab.
  if (c.req.method !== "GET" && c.req.header("Origin") !== new URL(c.req.url).origin) throw fail(403, "Wrong origin");
  await next();
  if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
});

app.get("/state", async (c) => {
  const ready = !!(await c.env.DB.prepare("SELECT 1 FROM users LIMIT 1").first());
  return c.json({ ready, canSetUp: (c.env.SETUP_KEY ?? "").length >= 12, brand: await getBrand(c.env) });
});

app.get("/manifest.webmanifest", async (c) => c.json(manifest(await getBrand(c.env)), 200, { "Content-Type": "application/manifest+json" }));

app.get("/icon/:size{180|192|512}", async (c) => {
  const own = (await getBrand(c.env)).icon ? await c.env.MAIL.get("brand/icon") : null;
  const body = own?.body ?? (await c.env.ASSETS.fetch(new URL(`/icon-${c.req.param("size")}.png`, c.req.url))).body;
  return new Response(body, { headers: { "Content-Type": "image/png", "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=300" } });
});

app.post("/setup", async (c) => {
  await limitLogins(c);
  const { key = "", name = "", ...body } = await c.req.json<{ key?: string; name?: string; username?: string; password?: string }>();
  if ((c.env.SETUP_KEY ?? "").length < 12) throw fail(503, "Set the SETUP_KEY secret first, with at least 12 characters");
  if (!(await same(String(key), c.env.SETUP_KEY))) throw fail(403, "That setup key is not right");
  if (!String(name).trim()) throw fail(400, "Enter the name people will see on your mail");
  const username = checkUsername(body.username);
  const password = checkNewPassword(body.password);
  const id = crypto.randomUUID();
  // One statement decides the winner, so two people submitting at once can't both become the owner.
  const added = await c.env.DB.prepare("INSERT INTO users (id, username, name, password, owner, created_at) SELECT ?, ?, ?, ?, 1, ? WHERE NOT EXISTS (SELECT 1 FROM users)")
    .bind(id, username, String(name).trim().slice(0, 100), await hashPassword(password), Date.now())
    .run();
  if (!added.meta.changes) throw fail(409, "Inboxflare is already set up");
  const setting = c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)");
  await c.env.DB.batch([setting.bind("vapid", JSON.stringify(await createVapidKeys())), setting.bind("site", new URL(c.req.url).origin), setting.bind("onboarding", "1")]);
  await startSession(c, id);
  return c.body(null, 204);
});

app.post("/login", async (c) => {
  const { username, password } = await c.req.json<{ username?: string; password?: string }>();
  await login(c, String(username ?? ""), String(password ?? ""));
  return c.body(null, 204);
});

/** The invited person opens their link: first to see who it is for, then to choose a password. */
app.post("/join", async (c) => {
  const { token, password } = await c.req.json<{ token?: string; password?: string }>();
  const hash = await hashToken(String(token ?? ""));
  const invited = await c.env.DB.prepare("SELECT u.id, u.name, u.username, u.password IS NULL AS first FROM invites i JOIN users u ON u.id = i.user_id WHERE i.token = ? AND i.expires_at > ?")
    .bind(hash, Date.now())
    .first<{ id: string; name: string; username: string; first: number }>();
  if (!invited) throw fail(404, "This link was used or is too old. Ask for a new one");
  if (password === undefined) {
    const [owner, shared] = await c.env.DB.batch<{ value: string }>([
      c.env.DB.prepare("SELECT name AS value FROM users WHERE owner = 1"),
      c.env.DB.prepare("SELECT a.email AS value FROM address_people p JOIN addresses a ON a.id = p.address_id WHERE p.user_id = ? ORDER BY a.email LIKE '*@%', a.email").bind(invited.id),
    ]);
    return c.json({ name: invited.name, username: invited.username, first: !!invited.first, owner: owner!.results[0]!.value, addresses: shared!.results.map((r) => r.value) });
  }
  const hashed = await hashPassword(checkNewPassword(password));
  const [used] = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password = ? WHERE id = (SELECT user_id FROM invites WHERE token = ?)").bind(hashed, hash),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = (SELECT user_id FROM invites WHERE token = ?)").bind(hash),
    c.env.DB.prepare("DELETE FROM invites WHERE token = ?").bind(hash),
  ]);
  if (!used!.meta.changes) throw fail(404, "This link was used or is too old. Ask for a new one");
  await startSession(c, invited.id);
  return c.body(null, 204);
});

app.use(requireUser);

app.post("/logout", async (c) => {
  await logout(c);
  return c.body(null, 204);
});

app.get("/me", async (c) => {
  const [vapid, onboarding, cloudflare, helper] = await Promise.all([
    c.env.DB.prepare("SELECT value FROM settings WHERE key = 'vapid'").first<string>("value"),
    c.env.DB.prepare("SELECT 1 FROM settings WHERE key = 'onboarding'").first(),
    getSecret(c.env, "cloudflare"),
    getAi(c.env),
  ]);
  return c.json({ ...c.get("user"), pushKey: vapid ? JSON.parse(vapid).publicKey : null, onboarding: !!onboarding, cloudflare: !!cloudflare, ai: helper && credit(helper) });
});

app.patch("/me", async (c) => {
  const name = String((await c.req.json<{ name?: string }>()).name ?? "").trim().slice(0, 100);
  if (!name) throw fail(400, "Enter a name");
  await c.env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, c.get("user").id).run();
  return c.body(null, 204);
});

app.put("/password", async (c) => {
  const { id } = c.get("user");
  await limitLogins(c, id);
  const { current, password } = await c.req.json<{ current?: string; password?: string }>();
  const stored = await c.env.DB.prepare("SELECT password, owner FROM users WHERE id = ?").bind(id).first<{ password: string; owner: number }>();
  if (!(await fits(c.env, String(current ?? ""), stored))) throw fail(403, "Your current password is not right");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET password = ? WHERE id = ?").bind(await hashPassword(checkNewPassword(password)), id),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").bind(id, c.get("session")),
  ]);
  return c.body(null, 204);
});

app.put("/push", async (c) => {
  const { endpoint = "", keys } = await c.req.json<{ endpoint?: string; keys?: { p256dh: string; auth: string } }>();
  if (!isPushEndpoint(endpoint) || !keys?.p256dh || !keys.auth) throw fail(400, "This browser's notification service is not supported");
  // The address can change after setup, and Apple checks it.
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT OR REPLACE INTO push_devices (endpoint, session_id, p256dh, auth) VALUES (?, ?, ?, ?)").bind(endpoint, c.get("session"), keys.p256dh, keys.auth),
    c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('site', ?)").bind(new URL(c.req.url).origin),
  ]);
  return c.body(null, 204);
});

app.delete("/push", async (c) => {
  await c.env.DB.prepare("DELETE FROM push_devices WHERE endpoint = ? AND session_id IN (SELECT id FROM sessions WHERE user_id = ?)").bind((await c.req.json<{ endpoint: string }>()).endpoint, c.get("user").id).run();
  return c.body(null, 204);
});

app.post("/push/test", async (c) => {
  const sent = await notify(c.env, c.get("user").id, { title: (await getBrand(c.env)).name, body: "Notifications work on this device", url: "/", tag: "test", unread: await unreadCount(c.env, c.get("user")) });
  if (!sent) throw fail(502, "No device accepted the notification. Turn notifications off and on again");
  return c.body(null, 204);
});

app.route("/addresses", addresses);
app.route("/team", team);
app.route("/settings", settings);
app.route("/", ai);
app.route("/", mail);

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((error, c) => {
  if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
  if (error instanceof SyntaxError) return c.json({ error: "The request was not valid" }, 400);
  console.error(error);
  return c.json({ error: "Something went wrong on the server" }, 500);
});

export default { fetch: app.fetch, email: receive } satisfies ExportedHandler<Env>;
