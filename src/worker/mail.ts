import { type Context, Hono } from "hono";
import { type App, fail } from "./auth.ts";
import { candidates, isEmail, replyHeaders, stripId, textFromEditor } from "./lib.ts";
import { deleteForever, type File as Stored, findAddress, listThreads, readableBy, save } from "./store.ts";

const VIEWS = ["inbox", "starred", "sent", "archive", "spam", "trash"];
const FOLDERS = ["inbox", "archive", "spam", "trash"];
const SAFE_IMAGES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_WRITTEN = 600_000; // characters; a D1 row holds 2 MB
const MAX_FILES = 18 * 1024 * 1024; // Cloudflare's limit is 25 MiB after encoding, which adds about a third

export const mail = new Hono<App>();

mail.get("/threads", async (c) => {
  const { view = "inbox", address, q, filter, page } = c.req.query();
  if (!VIEWS.includes(view)) throw fail(400, "Unknown folder");
  return c.json(await listThreads(c.env, c.get("user"), { view, address, q, filter, page: Math.max(0, Math.trunc(Number(page)) || 0) }));
});

mail.get("/threads/:id", async (c) => {
  const id = c.req.param("id");
  const user = c.get("user");
  const [threads, messages, files] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(`SELECT id, address, subject, folder, unread, starred FROM threads WHERE id = ? AND box ${readableBy(user)}`).bind(id, user.id),
    c.env.DB.prepare(
      `SELECT id, direction, from_name AS fromName, from_email AS fromEmail, reply_to AS replyTo, to_list, cc_list, bcc_list, subject, text,
         has_html AS html, remote_images AS remoteImages, unverified, created_at AS at FROM messages WHERE thread_id = ? ORDER BY created_at`,
    ).bind(id),
    c.env.DB.prepare("SELECT a.id, a.message_id, a.name, a.type, a.size FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.thread_id = ? AND a.cid IS NULL").bind(id),
  ]);
  if (!threads!.results[0]) throw fail(404, "This conversation was deleted");
  return c.json({
    ...threads!.results[0],
    messages: messages!.results.map(({ to_list, cc_list, bcc_list, ...m }) => ({
      ...m,
      to: JSON.parse(String(to_list)),
      cc: JSON.parse(String(cc_list)),
      bcc: JSON.parse(String(bcc_list)),
      files: files!.results.filter((f) => f.message_id === m.id),
    })),
  });
});

const idsFrom = (ids: unknown) => {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some((i) => typeof i !== "string")) throw fail(400, "Choose between 1 and 50 conversations");
  return ids as string[];
};

mail.patch("/threads", async (c) => {
  const body = await c.req.json<{ ids: string[]; folder?: string; starred?: boolean; unread?: boolean }>();
  const ids = idsFrom(body.ids);
  const set: string[] = [];
  const args: (string | number)[] = [];
  if (body.folder !== undefined) {
    if (!FOLDERS.includes(body.folder)) throw fail(400, "Unknown folder");
    set.push("folder = ?"), args.push(body.folder);
  }
  if (typeof body.starred === "boolean") set.push("starred = ?"), args.push(Number(body.starred));
  if (typeof body.unread === "boolean") set.push("unread = ?"), args.push(Number(body.unread));
  if (!set.length) throw fail(400, "Nothing to change");
  await c.env.DB.prepare(`UPDATE threads SET ${set.join(", ")} WHERE id IN (${ids.map(() => "?").join(",")}) AND box ${readableBy(c.get("user"))}`).bind(...args, ...ids, c.get("user").id).run();
  return c.body(null, 204);
});

mail.delete("/threads", async (c) => {
  await deleteForever(c.env, c.get("user"), idsFrom((await c.req.json<{ ids: string[] }>()).ids));
  return c.body(null, 204);
});

mail.get("/counts", async (c) => {
  const user = c.get("user");
  const row = await c.env.DB.prepare(
    `SELECT COUNT(CASE WHEN folder = 'inbox' THEN 1 END) AS inbox, COUNT(CASE WHEN folder = 'spam' THEN 1 END) AS spam,
       (SELECT COUNT(*) FROM drafts WHERE user_id = ?) AS drafts
     FROM threads WHERE folder IN ('inbox', 'spam') AND unread = 1 AND box ${readableBy(user)}`,
  )
    .bind(user.id, user.id)
    .first();
  return c.json(row);
});

/** People who wrote to you, newest first, for suggestions while addressing mail. */
mail.get("/people", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT m.from_email AS email, m.from_name AS name, MAX(m.created_at) AS at FROM messages m JOIN threads t ON t.id = m.thread_id
     WHERE m.direction = 'in' AND t.folder NOT IN ('spam', 'trash') AND t.box ${readableBy(c.get("user"))} GROUP BY m.from_email ORDER BY at DESC LIMIT 200`,
  )
    .bind(c.get("user").id)
    .all();
  return c.json(results.map(({ email, name }) => ({ email, name })));
});

/** What else you have from someone, shown beside their message. */
mail.get("/people/:email", async (c) => {
  const email = c.req.param("email").toLowerCase();
  const except = c.req.query("except") ?? "";
  const user = c.get("user");
  const mine = `m.from_email = ? AND t.box ${readableBy(user)}`;
  const shown = `${mine} AND t.folder NOT IN ('spam', 'trash') AND t.id != ?`;
  const [since, threads, files] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(`SELECT MIN(m.created_at) AS at FROM messages m JOIN threads t ON t.id = m.thread_id WHERE ${mine}`).bind(email, user.id),
    c.env.DB.prepare(`SELECT t.id, t.subject, MAX(m.created_at) AS at FROM messages m JOIN threads t ON t.id = m.thread_id WHERE ${shown} GROUP BY t.id ORDER BY at DESC LIMIT 4`).bind(email, user.id, except),
    c.env.DB.prepare(
      `SELECT a.id, a.name, a.type, a.size FROM attachments a JOIN messages m ON m.id = a.message_id JOIN threads t ON t.id = m.thread_id
       WHERE ${shown} AND a.cid IS NULL ORDER BY m.created_at DESC LIMIT 4`,
    ).bind(email, user.id, except),
  ]);
  return c.json({ since: since!.results[0]?.at ?? null, threads: threads!.results, files: files!.results });
});

mail.get("/drafts", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, body, updated_at AS at FROM drafts WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200").bind(c.get("user").id).all<{ id: string; body: string; at: number }>();
  return c.json(results.map(({ id, body, at }) => ({ ...JSON.parse(body), id, at })));
});

mail.put("/drafts/:id", async (c) => {
  const id = c.req.param("id");
  const body = JSON.stringify(await c.req.json());
  if (!/^[\w-]{8,64}$/.test(id) || body[0] !== "{") throw fail(400, "The draft was not valid");
  if (body.length > MAX_WRITTEN) throw fail(413, "This draft is too long to save");
  await c.env.DB.prepare(
    `INSERT INTO drafts (id, user_id, body, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at WHERE user_id = excluded.user_id`,
  )
    .bind(id, c.get("user").id, body, Date.now())
    .run();
  return c.body(null, 204);
});

mail.delete("/drafts/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM drafts WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.body(null, 204);
});

/** Every way to a message or its files goes through here, so no one opens mail of an address they were not given. */
const messageFor = (c: Context<App>, id: string) =>
  c.env.DB.prepare(`SELECT m.thread_id, m.message_id, m.refs FROM messages m JOIN threads t ON t.id = m.thread_id WHERE m.id = ? AND t.box ${readableBy(c.get("user"))}`)
    .bind(id, c.get("user").id)
    .first<{ thread_id: string; message_id: string; refs: string }>();
async function fileFor(c: Context<App>, id: string) {
  const row = await c.env.DB.prepare(
    `SELECT a.name, a.type FROM attachments a JOIN messages m ON m.id = a.message_id JOIN threads t ON t.id = m.thread_id WHERE a.id = ? AND t.box ${readableBy(c.get("user"))}`,
  )
    .bind(id, c.get("user").id)
    .first<{ name: string; type: string }>();
  const object = row && (await c.env.MAIL.get(`file/${id}`));
  return object ? { ...row, object } : null;
}

/** The email's own HTML, shown in a sandboxed frame: no scripts, no forms, no remote content until asked. */
mail.get("/messages/:id/html", async (c) => {
  const id = c.req.param("id");
  if (!(await messageFor(c, id))) throw fail(404, "Not found");
  const [html, { results: inline }] = await Promise.all([
    c.env.MAIL.get(`html/${id}`),
    c.env.DB.prepare("SELECT id, cid FROM attachments WHERE message_id = ? AND cid IS NOT NULL").bind(id).all<{ id: string; cid: string }>(),
  ]);
  if (!html) throw fail(404, "Not found");
  let body = await html.text();
  for (const image of inline) body = body.replaceAll(`cid:${image.cid}`, `/api/files/${image.id}`);
  // The page paints itself dark at once; the app then fixes colours the email sets itself.
  const dark = c.req.query("dark") ? ":root{color-scheme:dark}body{background:#1c1c1e;color:#f5f5f7}" : "";
  const remote = c.req.query("images") ? " https:" : "";
  const page = new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><base target="_blank">
<style>html{overflow-x:auto;overflow-y:hidden}body{margin:0;font:15px/1.55 system-ui,sans-serif;color:#171717;overflow-wrap:anywhere}img{max-width:100%;height:auto}${dark}</style>${body}`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": `sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src 'self' data:${remote}; style-src 'unsafe-inline'; font-src data:${remote}; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`,
      },
    },
  );
  // The CSP already blocks scripts. A <meta> refresh could still move the frame to another site, so those go too.
  const drop = { element: (e: Element) => void e.remove() };
  let seenViewport = 0;
  return new HTMLRewriter()
    .on("script, iframe, object, embed, form input, form button, link", drop)
    .on("meta", { element: (e) => void (e.hasAttribute("http-equiv") || (e.getAttribute("name") === "viewport" && seenViewport++) ? e.remove() : 0) })
    .transform(page);
});

const disposition = (name: string, inline = false) => `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16)}`)}`;

mail.get("/messages/:id/original", async (c) => {
  const raw = (await messageFor(c, c.req.param("id"))) && (await c.env.MAIL.get(`raw/${c.req.param("id")}`));
  if (!raw) throw fail(404, "There is no original for this message");
  return new Response(raw.body, { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": disposition("message.eml") } });
});

mail.get("/files/:id", async (c) => {
  const file = await fileFor(c, c.req.param("id"));
  if (!file) throw fail(404, "This file was deleted");
  // Anything but a plain image downloads: HTML or SVG opened here would run on our own origin.
  const image = SAFE_IMAGES.includes(file.type);
  return new Response(file.object.body, {
    headers: {
      "Content-Type": image ? file.type : "application/octet-stream",
      "Content-Disposition": disposition(file.name, image),
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=604800, immutable",
    },
  });
});

type Draft = { from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text?: string; html?: string; replyTo?: string; forwardFiles?: string[]; draftId?: string };

mail.post("/send", async (c) => {
  const form = await c.req.formData();
  const draft = JSON.parse(String(form.get("message"))) as Draft;
  const from = String(draft.from).trim().toLowerCase();
  const user = c.get("user");
  const own = isEmail(from) ? await findAddress(c.env, candidates(from)) : null;
  const allowed = own && (await c.env.DB.prepare("SELECT 1 FROM address_people p JOIN addresses a ON a.id = p.address_id WHERE a.email = ? AND p.user_id = ?").bind(own.email, user.id).first());
  if (!own || !allowed || own.mode === "paused") throw fail(400, "Choose one of your own active addresses to send from");
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((s) => String(s).trim()).filter(Boolean))] : []);
  const [to, cc, bcc] = [list(draft.to), list(draft.cc), list(draft.bcc)];
  const everyone = [...to, ...cc, ...bcc];
  if (!to.length) throw fail(400, "Add someone to send this to");
  if (everyone.length > 50) throw fail(400, "Cloudflare allows 50 recipients per message");
  const wrong = everyone.find((e) => !isEmail(e));
  if (wrong) throw fail(400, `${wrong} is not an email address`);

  const files: Stored[] = await Promise.all(
    form.getAll("file").filter((f) => f instanceof File).map(async (f) => ({ name: f.name || "file", type: f.type || "application/octet-stream", content: await f.arrayBuffer() })),
  );
  for (const id of list(draft.forwardFiles).slice(0, 32)) {
    const file = await fileFor(c, id);
    if (!file) throw fail(404, "A file you are forwarding was deleted");
    files.push({ name: file.name, type: file.type, content: await file.object.arrayBuffer() });
  }
  if (files.length > 32) throw fail(400, "Cloudflare allows 32 files per message");
  if (files.reduce((n, f) => n + f.content.byteLength, 0) > MAX_FILES) throw fail(413, "Files can be 18 MB in total");

  const parent = draft.replyTo ? await messageFor(c, String(draft.replyTo)) : null;
  const parentRefs: string[] = parent ? JSON.parse(parent.refs) : [];
  const name = user.name;
  const subject = String(draft.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 900) || "(no subject)";
  const html = draft.html ? `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55">${draft.html}</div>` : undefined;
  if ((html ?? "").length > MAX_WRITTEN) throw fail(413, "This message is too long to send");
  const text = draft.html ? textFromEditor(String(draft.html)) : String(draft.text ?? "");

  let messageId: string;
  try {
    const sent = await c.env.EMAIL.send({
      from: { email: from, name },
      to, cc, bcc, subject, text, html,
      headers: parent ? replyHeaders(parent.message_id, parentRefs) : {},
      attachments: files.map((f) => ({ disposition: "attachment" as const, filename: f.name, type: f.type, content: f.content })),
    });
    messageId = stripId(sent.messageId);
  } catch (error) {
    console.error("send failed", error);
    throw fail(502, sendError(error));
  }
  if (draft.draftId) await c.env.DB.prepare("DELETE FROM drafts WHERE id = ? AND user_id = ?").bind(draft.draftId, user.id).run().catch(console.error);
  const person = (email: string) => ({ name: "", email: email.toLowerCase() });
  try {
    const { threadId } = await save(c.env, {
      id: crypto.randomUUID(), address: from, box: own.email, direction: "out", messageId, subject, text, html, files,
      refs: parent ? [...parentRefs, parent.message_id] : [],
      from: { name, email: from }, to: to.map(person), cc: cc.map(person), bcc: bcc.map(person),
      threadId: parent?.thread_id,
    });
    return c.json({ threadId }, 201);
  } catch (error) {
    // It has left the building. Reporting a failure here would make people send it twice.
    console.error("sent, but the copy was not saved", error);
    return c.json({ threadId: null }, 201);
  }
});

export function sendError(error: unknown): string {
  const { code = "", message = "" } = error as { code?: string; message?: string };
  const all = `${code} ${message}`.toLowerCase();
  if (/plan_restricted|10208|recipient_not_allowed|destination address/.test(all))
    return "Cloudflare did not send this. On the Workers Free plan it only delivers to addresses you verified; Workers Paid removes that limit";
  if (/sender|domain_not|not_verified|unauthorized/.test(all)) return "Cloudflare did not send this. Turn on sending for this domain under Addresses";
  if (/rate|quota|limit/.test(all)) return "Cloudflare did not send this because the account reached a sending limit. Try again later";
  return `Cloudflare did not send this: ${message || code || "unknown error"}`;
}
