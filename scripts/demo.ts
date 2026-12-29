// A filled, throwaway copy of the app on this computer. Nothing here reaches Cloudflare or sends real mail.
import { readFileSync } from "node:fs";
import { AI_KEY } from "./mock-cloudflare.ts";
import { email, startApp } from "./local-app.ts";

const port = Number(process.env.PORT ?? 5180);
const password = "demo-password";
const app = await startApp(port);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (app.stop(), process.exit(0)));
const must = async (r: Promise<{ status: number; data: any }>) => {
  const { status, data } = await r;
  if (status >= 400) throw new Error(`${status} ${JSON.stringify(data)}`);
  return data;
};
await app.setUp("Maya Okafor", "maya", password);
await must(app.call("PUT", "/settings/ai", { service: "anthropic", key: AI_KEY }));
const add = (local: string, mode = "inbox", forwardTo?: string) => must(app.call("POST", "/addresses", { zoneId: "z1", local, mode, forwardTo }));
await add("hello");
await add("orders", "both", "maya.okafor@gmail.com");
const jobs = await add("jobs");
await add("news");
// Ines answers job mail together with Maya. Her password is the same.
const { link } = await must(app.call("POST", "/team", { name: "Ines Moreau", username: "ines", addresses: [jobs.id] }));
await must(app.client().call("POST", "/join", { token: link.split("#")[1], password }));
await must(app.call("POST", "/team", { name: "Sam Haddad", username: "sam", addresses: [] }));

const picture = (name: string, file: string) => ({ name, type: file.endsWith("png") ? "image/png" : "image/jpeg", data: readFileSync(new URL(`./demo/${file}`, import.meta.url)) });
const pdf = (name: string, line: string) => {
  const draw = `BT /F 24 Tf 72 720 Td (${line}) Tj ET`;
  const parts = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>", `<</Length ${draw.length}>>stream\n${draw}\nendstream`];
  return { name, type: "application/pdf", data: Buffer.from(`%PDF-1.4\n${parts.map((p, i) => `${i + 1} 0 obj${p}endobj\n`).join("")}trailer<</Root 1 0 R>>`) };
};
const receipt = `<div style="font-family:Arial;padding:16px"><h2 style="margin:0 0 12px">Order 4471 is on its way</h2><table cellpadding="8" style="border-collapse:collapse;width:100%"><tr><td>Kraft board, 700 x 1000 mm</td><td align="right">40</td><td align="right">$86.00</td></tr><tr><td>Oil-based enamel, ivory</td><td align="right">2</td><td align="right">$31.50</td></tr><tr style="border-top:1px solid #ccc"><td><b>Total</b></td><td></td><td align="right"><b>$117.50</b></td></tr></table><img src="https://paperworks.example/open.gif" width="1" height="1"></div>`;
const newsletter = `<body style="margin:0;background:#f4f1ea"><table width="100%" bgcolor="#f4f1ea"><tr><td align="center" style="padding:24px"><table width="480" bgcolor="#ffffff" style="font-family:Georgia;color:#222"><tr><td style="padding:28px"><p style="color:#999;font-size:12px;margin:0">ISSUE 12</p><h1 style="color:#111;margin:8px 0 12px">Signs worth stopping for</h1><p style="line-height:1.6">Nine shopfronts, painted by hand, and the people who still make them. <a href="https://meridian.example">Read the story</a></p><a href="https://meridian.example" style="display:inline-block;background:#b8322a;color:#fff;padding:12px 20px;text-decoration:none">Open the issue</a><p style="background:#fff6d6;color:#5c4a00;padding:12px;margin:20px 0 0">Subscribers get two prints with this issue.</p></td></tr></table></td></tr></table></body>`;
const priya = "Priya Raman <priya@fieldnotes.example>";

// [hours ago, to, from, subject, text, more]
type Extra = { html?: string; files?: ReturnType<typeof picture>[]; re?: number; read?: boolean; star?: boolean };
const mail: [number, string, string, string, string, Extra?][] = [
  [1700, "hello", priya, "New café on Mill Lane", "Hi Maya,\n\nWe take over the old bakery in the new year and need a sign. The floor plan is attached.\n\nPriya", { files: [picture("Floor plan.png", "floor-plan.png")], read: true }],
  [430, "hello", priya, "Colour of the wall", "These are the five we are choosing from. Which one suits brass?\n\nPriya", { files: [picture("Wall colours.jpg", "wall-colours.jpg")], read: true }],
  [190, "jobs", "Jonas Berg <jonas@bergpress.example>", "Apprenticeship question", "Do you take on beginners? I have done two years of letterpress.\n\nJonas", { read: true }],
  [150, "orders", "Atelier Supply <accounts@ateliersupply.example>", "Your invoice for December", "Total $318.40, paid by card. Thank you for a good year.", { files: [pdf("Invoice 2208.pdf", "Invoice 2208")], read: true }],
  [120, "hello", "Ines Moreau <ines@dorure.example>", "Gold leaf workshop", "Two places left on the 21st. I kept one for you until Monday.\n\nInes", { read: true, star: true }],
  [70, "hello", priya, "Café sign approved", "Hi Maya,\n\nWe settled on the brass letters. Could you send a quote by Friday?\n\nPriya"],
  [27, "orders", "Harbour Bank <notices@harbourbank.example>", "Payment received from Corner Oven", "$2,480.00 reached your business account."],
  [25, "hello", "Sam Haddad <sam@haddadfitting.example>", "Installing on Friday", "Scaffold is booked for 7. I will bring the long drill bits and the level.\n\nSam"],
  [24, "news", "Meridian Magazine <desk@meridian.example>", "Photos for the shopfront issue", "Could you send three pictures in print size by the 14th?", { read: true }],
  [4, "orders", "Paperworks <billing@paperworks.example>", "Order 4471 is on its way", "", { html: receipt, read: true }],
  [5, "news", "Meridian Magazine <desk@meridian.example>", "Issue 12 is out", "", { html: newsletter, read: true }],
  [2.5, "jobs", "Tomasz Lind <tomasz@lindwork.example>", "Sign painter, free in spring", "Hi,\n\nI paint by hand and saw your work on the Harbour Street bakery. Do you take on freelancers?\n\nTomasz"],
  [1.6, "orders", "Dana Weiss <dana@corneroven.example>", "Second sign for the new shop", "Hello Maya,\n\nWe open in March and would like the same lettering, a little wider. Can you come and measure next week?\n\nThe wall is 3.2 m across.\n\nDana"],
  [0.2, "hello", priya, "Re: Café sign approved", "Hi Maya,\n\nThe landlord signed off this morning, so please go ahead with the brass letters. The signed quote is attached, along with a picture of the front so you can see how the light falls before noon.\n\nWould fitting on the 21st work? We open at 8, so anything before that is quiet.\n\nPriya", { re: 5, star: true, files: [pdf("Signed quote.pdf", "Quote 118, signed"), picture("Shopfront, morning light.jpg", "shopfront.jpg")] }],
];
const threads = async () => (await must(app.call("GET", "/threads"))).threads as { id: string; subject: string }[];
for (const [i, [, to, from, subject, text, more]] of mail.entries()) {
  if (more?.re) {
    // Maya's answer comes before the reply to it.
    const { id } = (await threads()).find((t) => subject.endsWith(t.subject))!;
    const { messages } = await must(app.call("GET", `/threads/${id}`));
    const form = new FormData();
    form.set("message", JSON.stringify({ from: "hello@northlight.studio", to: ["priya@fieldnotes.example"], cc: [], bcc: [], subject, text: "The quote and drawings are attached. Brass takes three weeks from approval.\n\nMaya", replyTo: messages[0].id }));
    form.append("file", new File([pdf("", "Quote 118").data], "Quote 118.pdf", { type: "application/pdf" }));
    await must(app.call("POST", "/send", form));
  }
  const { status, text: error } = await app.deliver(`${to}@northlight.studio`, email({ from, to: `${to}@northlight.studio`, subject, id: `m${i}@example.com`, text, html: more?.html, files: more?.files, headers: more?.re ? `In-Reply-To: <m${more.re}@example.com>` : undefined }));
  if (status >= 400) throw new Error(error);
}
for (const [patch, match] of [[{ unread: false }, (m: Extra) => m.read], [{ starred: true }, (m: Extra) => m.star]] as const) {
  const subjects = mail.filter((m) => m[5] && match(m[5])).map((m) => m[3].replace("Re: ", ""));
  await must(app.call("PATCH", "/threads", { ids: (await threads()).filter((t) => subjects.includes(t.subject)).map((t) => t.id), ...patch }));
}
await must(app.call("PUT", "/drafts/demo-draft-1", { from: "hello@northlight.studio", to: ["ines@dorure.example"], cc: [], bcc: [], subject: "Re: Gold leaf workshop", html: "Hi Ines,<div><br></div><div>Please keep my place. Is there parking for a van?</div>" }));

const ago = (hours: number) => Math.round(Date.now() - hours * 3_600_000);
app.sql([
  ...mail.map(([hours], i) => `UPDATE messages SET created_at = ${ago(hours)} WHERE message_id = 'm${i}@example.com';`),
  `UPDATE messages SET created_at = ${ago(46)} WHERE direction = 'out';`,
  "UPDATE threads SET last_at = (SELECT max(created_at) FROM messages WHERE thread_id = threads.id);",
].join(" "));

console.log(`Open ${app.origin} and sign in as maya with the password: ${password}\nInes can sign in too, as ines with the same password, and sees only jobs@\nPress Ctrl+C to stop. Everything in it is then deleted.`);
