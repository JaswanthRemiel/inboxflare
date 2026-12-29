import { type Person, searchQuery, snippet } from "./lib.ts";

export type User = { id: string; name: string; owner: boolean };

/**
 * Follows a `box` column and limits rows to what this person may read. Takes one parameter: their id.
 * Mail of an address that was removed belongs to no one, so the owner gets it.
 */
export const readableBy = (user: User) =>
  user.owner
    ? "NOT IN (SELECT a.email FROM addresses a WHERE NOT EXISTS (SELECT 1 FROM address_people p WHERE p.address_id = a.id AND p.user_id = ?))"
    : "IN (SELECT a.email FROM addresses a JOIN address_people p ON p.address_id = a.id WHERE p.user_id = ?)";

export type File = { name: string; type: string; content: Uint8Array<ArrayBuffer> | ArrayBuffer; cid?: string };
export type NewMessage = {
  id: string;
  address: string;
  box: string; // the addresses row it belongs to; differs from `address` for the catch-all
  direction: "in" | "out";
  messageId: string;
  refs: string[];
  from: Person;
  replyTo?: string;
  to: Person[];
  cc: Person[];
  bcc: Person[];
  subject: string;
  text: string;
  html?: string;
  remoteImages?: boolean;
  unverified?: boolean;
  spam?: boolean;
  threadId?: string;
  files: File[];
};

const MAX_TEXT = 200_000; // a D1 row holds 2 MB at most; the full message is always in R2

export async function findAddress(env: Env, options: string[]) {
  const { results } = await env.DB.prepare(`SELECT email, mode, forward_to FROM addresses WHERE email IN (${options.map(() => "?").join(",")})`)
    .bind(...options)
    .all<{ email: string; mode: string; forward_to: string | null }>();
  return options.map((o) => results.find((r) => r.email === o)).find(Boolean) ?? null;
}

/** Files go to R2 first and all rows follow in one transaction, so a row never points at something missing. */
export async function save(env: Env, m: NewMessage): Promise<{ threadId: string; folder: string }> {
  const files = m.files.map((f) => ({ ...f, id: crypto.randomUUID() }));
  await Promise.all([
    ...(m.html ? [env.MAIL.put(`html/${m.id}`, m.html)] : []),
    ...files.map((f) => env.MAIL.put(`file/${f.id}`, f.content)),
  ]);

  const refs = m.refs.slice(-80); // D1 takes 100 parameters per statement
  const parent = m.threadId
    ? await env.DB.prepare("SELECT id, folder FROM threads WHERE id = ?").bind(m.threadId).first<{ id: string; folder: string }>()
    : refs.length
      ? await env.DB.prepare(
          `SELECT t.id, t.folder FROM messages m JOIN threads t ON t.id = m.thread_id
           WHERE m.address = ? AND t.box = ? AND m.message_id IN (${refs.map(() => "?").join(",")}) LIMIT 1`,
        )
          .bind(m.address, m.box, ...refs)
          .first<{ id: string; folder: string }>()
      : null;

  const now = Date.now();
  const text = m.text.slice(0, MAX_TEXT);
  const incoming = Number(m.direction === "in");
  const others = m.direction === "in" ? [m.from] : [...m.to, ...m.cc];
  const who = others.map((p) => p.name || p.email).join(", ").slice(0, 200);
  const threadId = parent?.id ?? crypto.randomUUID();
  // A reply brings an archived conversation back. Trash and spam stay where the user put them.
  const folder = parent ? (incoming && !m.spam && parent.folder === "archive" ? "inbox" : parent.folder) : m.spam ? "spam" : incoming ? "inbox" : "archive";

  await env.DB.batch([
    parent
      ? env.DB.prepare(
          `UPDATE threads SET last_at = ?, snippet = ?, folder = ?, messages = messages + 1, unread = MAX(unread, ?),
             has_in = MAX(has_in, ?), has_out = MAX(has_out, ?), who = CASE WHEN ? THEN ? ELSE who END WHERE id = ?`,
        ).bind(now, snippet(text), folder, incoming, incoming, 1 - incoming, incoming, who, threadId)
      : env.DB.prepare(
          `INSERT INTO threads (id, box, address, subject, who, snippet, folder, unread, has_in, has_out, messages, last_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        ).bind(threadId, m.box, m.address, m.subject, who, snippet(text), folder, incoming, incoming, 1 - incoming, now),
    env.DB.prepare(
      `INSERT INTO messages (id, thread_id, address, direction, message_id, refs, from_name, from_email, reply_to, to_list, cc_list, bcc_list,
         subject, text, has_html, remote_images, unverified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      m.id, threadId, m.address, m.direction, m.messageId, JSON.stringify(m.refs), m.from.name, m.from.email, m.replyTo ?? null,
      JSON.stringify(m.to), JSON.stringify(m.cc), JSON.stringify(m.bcc), m.subject, text, Number(!!m.html), Number(!!m.remoteImages), Number(!!m.unverified), now,
    ),
    ...files.map((f) =>
      env.DB.prepare("INSERT INTO attachments (id, message_id, name, type, size, cid) VALUES (?, ?, ?, ?, ?, ?)").bind(f.id, m.id, f.name, f.type, f.content.byteLength, f.cid ?? null),
    ),
    env.DB.prepare("INSERT INTO search (thread_id, people, subject, body) VALUES (?, ?, ?, ?)").bind(
      threadId, [m.from, ...m.to, ...m.cc].map((p) => `${p.name} ${p.email}`).join(" "), m.subject, text,
    ),
  ]);
  return { threadId, folder };
}

export type ListQuery = { view: string; address?: string; q?: string; filter?: string; page: number };
const PAGE = 50;
const HAS_FILES = "FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.thread_id = threads.id AND a.cid IS NULL";

export async function listThreads(env: Env, user: User, { view, address, q, filter, page }: ListQuery) {
  const where = [`box ${readableBy(user)}`];
  const args: (string | number)[] = [user.id];
  if (q !== undefined) {
    const words = searchQuery(q);
    if (!words) return { total: 0, threads: [] };
    where.push("id IN (SELECT thread_id FROM search WHERE search MATCH ?)", "folder NOT IN ('trash', 'spam')");
    args.push(words);
  } else if (view === "sent") where.push("has_out = 1", "folder NOT IN ('trash', 'spam')");
  else if (view === "starred") where.push("starred = 1", "folder != 'trash'");
  else where.push("folder = ?"), args.push(view);
  if (view === "archive" && q === undefined) where.push("has_in = 1"); // mail that was only sent lives in Sent
  if (address) where.push("address = ?"), args.push(address);
  if (filter === "unread") where.push("unread = 1");
  if (filter === "files") where.push(`EXISTS (SELECT 1 ${HAS_FILES})`);
  const match = where.join(" AND ");
  const [threads, count] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare(
      `SELECT id, address, subject, who, snippet, folder, unread, starred, messages, last_at AS lastAt,
         (SELECT json_group_array(json_object('id', id, 'name', name, 'type', type, 'size', size)) FROM (SELECT a.id, a.name, a.type, a.size ${HAS_FILES} ORDER BY m.created_at DESC LIMIT 3)) AS files
       FROM threads WHERE ${match} ORDER BY last_at DESC LIMIT ${PAGE} OFFSET ?`,
    ).bind(...args, page * PAGE),
    // Counting stops at 1,000, so an open tab can't use up the daily D1 reads of a large mailbox.
    env.DB.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM threads WHERE ${match} LIMIT 1000)`).bind(...args),
  ]);
  return { total: Number(count!.results[0]!.n), threads: threads!.results.map((t) => ({ ...t, files: JSON.parse(String(t.files)) })) };
}

export const unreadCount = async (env: Env, user: User) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM threads WHERE folder = 'inbox' AND unread = 1 AND box ${readableBy(user)}`).bind(user.id).first<number>("n")) ?? 0;

/** Permanent. Only conversations already in Trash are touched. */
export async function deleteForever(env: Env, user: User, ids: string[]) {
  for (const id of ids) {
    const inTrash = await env.DB.prepare(`SELECT 1 FROM threads WHERE id = ? AND folder = 'trash' AND box ${readableBy(user)}`).bind(id, user.id).first();
    if (!inTrash) continue;
    const [messages, files] = await env.DB.batch<{ id: string }>([
      env.DB.prepare("SELECT id FROM messages WHERE thread_id = ?").bind(id),
      env.DB.prepare("SELECT a.id FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.thread_id = ?").bind(id),
    ]);
    const keys = [...messages!.results.flatMap((m) => [`raw/${m.id}`, `html/${m.id}`]), ...files!.results.map((f) => `file/${f.id}`)];
    for (let i = 0; i < keys.length; i += 1000) await env.MAIL.delete(keys.slice(i, i + 1000));
    await env.DB.batch([env.DB.prepare("DELETE FROM search WHERE thread_id = ?").bind(id), env.DB.prepare("DELETE FROM threads WHERE id = ?").bind(id)]);
  }
}
