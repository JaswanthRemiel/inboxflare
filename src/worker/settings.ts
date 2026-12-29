import { Hono } from "hono";
import { checkAi, listModels, readAi } from "./ai.ts";
import { type App, fail, requireOwner } from "./auth.ts";
import { checkToken } from "./cloudflare.ts";
import { COLOURS } from "./lib.ts";
import { dropSecret, putSecret } from "./secrets.ts";

export type Brand = { name: string; colour: string; icon: number }; // icon: when it was uploaded, 0 for none

export async function getBrand(env: Env): Promise<Brand> {
  const stored = await env.DB.prepare("SELECT value FROM settings WHERE key = 'brand'").first<string>("value");
  return { name: "Inboxflare", colour: "blue", icon: 0, ...(stored && JSON.parse(stored)) };
}

/** What a phone needs to install the app, with your name and icon. */
export const manifest = ({ name, icon }: Brand) => ({
  id: "/", name, short_name: name, description: "Email for your own domains",
  start_url: "/", scope: "/", display: "standalone", background_color: "#ffffff", theme_color: "#ffffff",
  icons: [["192", "any"], ["512", "any"], ["512", "maskable"]].map(([size, purpose]) => ({ src: `/api/icon/${size}?v=${icon}`, sizes: `${size}x${size}`, type: "image/png", purpose })),
});

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export const settings = new Hono<App>();
settings.use(requireOwner);

settings.put("/brand", async (c) => {
  const form = await c.req.formData();
  const name = String(form.get("name") ?? "").trim().slice(0, 40);
  const colour = String(form.get("colour"));
  if (!name) throw fail(400, "Enter a name");
  if (!COLOURS.includes(colour)) throw fail(400, "Choose one of the colours");
  let { icon } = await getBrand(c.env);
  const file = form.get("icon");
  if (file instanceof File) {
    const data = new Uint8Array(await file.arrayBuffer());
    if (data.length > 1_000_000 || PNG.some((b, i) => data[i] !== b)) throw fail(400, "The icon must be a PNG of up to 1 MB");
    await c.env.MAIL.put("brand/icon", data);
    icon = Date.now();
  } else if (form.get("icon") === "none") icon = 0;
  await c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('brand', ?)").bind(JSON.stringify({ name, colour, icon })).run();
  return c.body(null, 204);
});

/** The owner reached the end of the setup screens, so the app opens on the inbox from now on. */
settings.delete("/onboarding", async (c) => {
  await c.env.DB.prepare("DELETE FROM settings WHERE key = 'onboarding'").run();
  return c.body(null, 204);
});

settings.put("/cloudflare", async (c) => {
  const token = String((await c.req.json<{ token?: string }>()).token ?? "").trim();
  if (!token) throw fail(400, "Paste the token");
  await checkToken(c.env, token);
  await putSecret(c.env, "cloudflare", token);
  return c.body(null, 204);
});

settings.put("/ai", async (c) => {
  const ai = readAi(await c.req.json());
  await checkAi(c.env, ai);
  await putSecret(c.env, "ai", JSON.stringify(ai));
  return c.body(null, 204);
});
settings.post("/ai/models", async (c) => c.json({ models: await listModels(c.env, readAi(await c.req.json())) }));
settings.delete("/ai", async (c) => {
  await dropSecret(c.env, "ai");
  return c.body(null, 204);
});
