import PostalMime, { type Address, type Email } from "postal-mime";
import { candidates, failsDmarc, hasRemoteImages, parseIds, type Person, snippet, stripId, textFromHtml } from "./lib.ts";
import { notify } from "./push.ts";
import { findAddress, save, unreadCount, type User } from "./store.ts";

const people = (list: Address[] = []): Person[] =>
  list.flatMap((a) => a.group ?? [a]).map((a) => ({ name: a.name ?? "", email: (a.address ?? "").toLowerCase() }));

/** Any error thrown here makes Cloudflare report a temporary failure, so the sending server tries again later. */
export async function receive(message: ForwardableEmailMessage, env: Env, ctx: ExecutionContext) {
  const to = message.to.toLowerCase();
  const address = await findAddress(env, candidates(to));
  if (!address) return message.setReject("Address not found");
  if (address.mode === "paused") return message.setReject("This address is not accepting mail");

  // Read before forwarding: the stream can only be read once.
  const raw = await new Response(message.raw).arrayBuffer();
  const keep = () => store(raw, message.from, address.email.startsWith("*@") ? to : address.email, address.email, env, ctx);
  if (address.mode === "inbox") return keep();
  if (address.mode === "both") await keep();
  try {
    await message.forward(address.forward_to!);
  } catch (error) {
    console.error(`forward from ${address.email} failed`, error);
    if (address.mode === "forward") await keep(); // better in the inbox than lost
  }
}

async function store(raw: ArrayBuffer, envelopeFrom: string, address: string, box: string, env: Env, ctx: ExecutionContext) {
  let mail: Email;
  try {
    mail = await PostalMime.parse(raw);
  } catch (error) {
    console.error("unreadable message kept as original", error);
    mail = { headers: [], attachments: [], text: "This message could not be read. Download the original to open it in another app." } as unknown as Email;
  }

  const messageId = stripId(mail.messageId) || `${await digest(raw)}@inboxflare.invalid`;
  // Mail servers deliver again when unsure the first try worked.
  if (await env.DB.prepare("SELECT 1 FROM messages WHERE address = ? AND message_id = ?").bind(address, messageId).first()) return;

  const id = crypto.randomUUID();
  const from = people(mail.from ? [mail.from] : [])[0];
  const sender = from?.email ? from : { name: "", email: envelopeFrom.toLowerCase() };
  const unverified = failsDmarc(mail.headers);
  const text = mail.text?.trim() || textFromHtml(mail.html ?? "");
  const subject = mail.subject?.trim() || "(no subject)";
  await env.MAIL.put(`raw/${id}`, raw);
  const { threadId, folder } = await save(env, {
    id, address, box, direction: "in", messageId, subject, text, unverified,
    spam: unverified,
    refs: parseIds(mail.references, mail.inReplyTo),
    from: sender,
    replyTo: people(mail.replyTo)[0]?.email,
    to: people(mail.to), cc: people(mail.cc), bcc: [],
    html: mail.html,
    remoteImages: hasRemoteImages(mail.html ?? ""),
    files: mail.attachments.map((a) => ({
      name: a.filename || "attachment",
      type: a.mimeType,
      content: typeof a.content === "string" ? new TextEncoder().encode(a.content) : (a.content as ArrayBuffer),
      // Only images the HTML really shows count as inline, so no attachment can hide.
      cid: a.contentId && mail.html?.includes(`cid:${stripId(a.contentId)}`) ? stripId(a.contentId) : undefined,
    })),
  });
  if (folder !== "inbox") return;
  const notice = { title: sender.name || sender.email, body: `${subject}\n${snippet(text)}`.slice(0, 300), url: `/mail/${threadId}`, tag: threadId };
  ctx.waitUntil(
    readers(env, box).then((users) => Promise.all(users.map(async (user) => notify(env, user.id, { ...notice, unread: await unreadCount(env, user) })))),
  );
}

async function readers(env: Env, box: string): Promise<User[]> {
  const { results } = await env.DB.prepare(
    "SELECT u.id, u.name, u.owner FROM users u JOIN address_people p ON p.user_id = u.id JOIN addresses a ON a.id = p.address_id WHERE a.email = ?",
  )
    .bind(box)
    .all<{ id: string; name: string; owner: number }>();
  return results.map((u) => ({ ...u, owner: !!u.owner }));
}

async function digest(raw: ArrayBuffer) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", raw))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
