import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { email, SETUP_KEY, startApp } from "../scripts/local-app.ts";
import { TOKEN } from "../scripts/mock-cloudflare.ts";

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(5291); });
after(() => app?.stop());

const inbox = async (view = "inbox") => (await app.call("GET", `/threads?view=${view}`)).data.threads;
const addresses = async () => (await app.call("GET", "/addresses")).data as { id: string; email: string; mode: string }[];
const rule = (to: string) => app.api.rules.find((r) => r.matchers[0]?.value === to);
const message = (o: object, files: File[] = []) => {
  const form = new FormData();
  form.set("message", JSON.stringify({ cc: [], bcc: [], ...o }));
  for (const f of files) form.append("file", f);
  return form;
};

test("only someone with the setup key can claim the app, once", async () => {
  assert.equal((await app.call("GET", "/threads")).status, 401);
  assert.equal((await app.call("POST", "/setup", { key: "wrong", name: "Eve", username: "eve", password: "a-long-password" })).status, 403);
  assert.equal((await app.call("POST", "/setup", { key: SETUP_KEY, name: "Maya", username: "maya", password: "short" })).status, 400);
  assert.equal((await app.call("POST", "/setup", { key: SETUP_KEY, name: "Maya Okafor", username: "Maya", password: "a-long-password" })).status, 204);
  assert.equal((await app.call("POST", "/setup", { key: SETUP_KEY, name: "Eve", username: "eve", password: "a-long-password" })).status, 409);
  // The setup screens come back until the owner finishes them.
  assert.equal((await app.call("GET", "/me")).data.onboarding, true);
  assert.equal((await app.call("DELETE", "/settings/onboarding")).status, 204);
  assert.equal((await app.call("GET", "/me")).data.onboarding, false);
  assert.equal((await app.call("POST", "/logout", undefined, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await app.call("GET", "/me")).data.name, "Maya Okafor");
});

test("Cloudflare is connected with a token that is checked and stored encrypted", async () => {
  assert.equal((await app.call("GET", "/addresses/domains")).status, 503);
  assert.equal((await app.call("PUT", "/settings/cloudflare", { token: "wrong" })).status, 502);
  assert.equal((await app.call("GET", "/me")).data.cloudflare, false);
  assert.equal((await app.call("PUT", "/settings/cloudflare", { token: TOKEN })).status, 204);
  assert.equal((await app.call("GET", "/me")).data.cloudflare, true);
  const stored = app.sql("SELECT key, value FROM settings").toString();
  assert.ok(stored.includes("secret:cloudflare") && !stored.includes(TOKEN));
});

test("domains show the forwards that already exist at Cloudflare", async () => {
  const { data } = await app.call("GET", "/addresses/domains");
  assert.deepEqual(data[0].elsewhere.map((r: any) => r.email), ["invoices@northlight.studio", "press@northlight.studio"]);
  assert.equal(data[1].receiving, false);
  const blocked = await app.call("POST", "/addresses/domains/z2/receiving");
  assert.equal(blocked.status, 409); // another provider still owns its MX records
  assert.match(blocked.data.error, /google/);
});

test("adding an address routes it here, and never takes one over silently", async () => {
  assert.equal((await app.call("POST", "/addresses", { zoneId: "z1", local: "Hello", mode: "inbox" })).status, 201);
  assert.deepEqual(rule("hello@northlight.studio")!.actions, [{ type: "worker", value: ["inboxflare"] }]);
  assert.equal((await app.call("POST", "/addresses", { zoneId: "z1", local: "press", mode: "inbox" })).status, 409);
  assert.equal(rule("press@northlight.studio")!.actions[0]!.type, "forward");
  assert.ok(!(await addresses()).some((a) => a.email.startsWith("press")));

  app.api.failNextWrite = true;
  const failed = await app.call("POST", "/addresses", { zoneId: "z1", local: "oops", mode: "inbox" });
  assert.match(failed.data.error, /Rule limit/);
  assert.ok(!(await addresses()).some((a) => a.email.startsWith("oops")));
});

test("moving a forward here can be undone", async () => {
  const original = structuredClone(rule("press@northlight.studio")!);
  const { data } = await app.call("POST", "/addresses", { zoneId: "z1", local: "press", mode: "both", forwardTo: "maya.okafor@gmail.com", takeOver: true });
  assert.equal(rule("press@northlight.studio")!.actions[0]!.type, "worker");
  assert.equal((await app.call("DELETE", `/addresses/${data.id}`)).status, 204);
  assert.deepEqual(rule("press@northlight.studio"), original);
});

test("forwarding needs an address its owner confirmed", async () => {
  const r = await app.call("POST", "/addresses", { zoneId: "z1", local: "team", mode: "forward", forwardTo: "new@example.com" });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /confirmation link/);
  assert.ok(app.api.destinations.some((d) => d.email === "new@example.com" && !d.verified));
});

test("mail arrives once, is searchable, and replies join the conversation", async () => {
  const first = email({ from: "Priya Raman <priya@example.com>", to: "hello@northlight.studio", subject: "Quote for the café sign", id: "m1@example.com", text: "Could you quote by Friday?" });
  await app.deliver("hello+web@northlight.studio", first);
  await app.deliver("hello+web@northlight.studio", first);
  const [thread, ...more] = await inbox();
  assert.equal(more.length, 0);
  assert.deepEqual([thread.who, thread.address, thread.unread, thread.messages], ["Priya Raman", "hello@northlight.studio", 1, 1]);
  assert.equal((await app.call("GET", "/threads?q=cafe")).data.total, 1);
  assert.equal((await app.call("GET", `/threads?q=${encodeURIComponent('"x OR')}`)).data.total, 0);

  const { data: open } = await app.call("GET", `/threads/${thread.id}`);
  const sent = await app.call("POST", "/send", message(
    { from: "hello@northlight.studio", to: ["priya@example.com"], subject: "Re: Quote for the café sign", text: "Yes, tomorrow.", replyTo: open.messages[0].id },
    [new File(["%PDF"], "quote.pdf", { type: "application/pdf" })],
  ));
  assert.deepEqual([sent.status, sent.data.threadId], [201, thread.id], JSON.stringify(sent.data));
  const { data: after } = await app.call("GET", `/threads/${thread.id}`);
  assert.equal(after.messages.length, 2);
  assert.equal(after.messages[1].files[0].name, "quote.pdf");
  const file = await app.call("GET", `/files/${after.messages[1].files[0].id}`);
  assert.match(file.headers.get("content-disposition")!, /^attachment/);
  assert.equal((await inbox("sent")).length, 1);
  assert.deepEqual((await inbox())[0].files, [{ id: after.messages[1].files[0].id, name: "quote.pdf", type: "application/pdf", size: 4 }]);
  const some = async (q: string) => (await app.call("GET", `/threads?${q}`)).data.total;
  assert.deepEqual([await some("filter=files"), await some("filter=unread"), await some("page=1")], [1, 1, 1]);

  // An archived conversation returns when someone answers.
  await app.call("PATCH", "/threads", { ids: [thread.id], folder: "archive", unread: false });
  assert.equal((await inbox()).length, 0);
  await app.deliver("hello@northlight.studio", email({ from: "priya@example.com", to: "hello@northlight.studio", subject: "Re: Quote", id: "m2@example.com", text: "Great", headers: "In-Reply-To: <m1@example.com>" }));
  assert.equal((await inbox())[0].id, thread.id);
});

test("a draft is kept until it is sent, and its formatting survives", async () => {
  const id = "draft-0001";
  const body = { from: "hello@northlight.studio", to: ["priya@example.com"], cc: [], bcc: [], subject: "Fitting day", html: "<div>See you <b>Tuesday</b></div>" };
  assert.equal((await app.call("PUT", `/drafts/${id}`, body)).status, 204);
  assert.equal((await app.call("GET", "/drafts")).data[0].html, body.html);
  assert.equal((await app.call("GET", "/counts")).data.drafts, 1);
  const { data } = await app.call("POST", "/send", message({ ...body, draftId: id }));
  const m = (await app.call("GET", `/threads/${data.threadId}`)).data.messages[0];
  assert.deepEqual([m.text, m.html], ["See you Tuesday", 1]);
  assert.match((await app.call("GET", `/messages/${m.id}/html`)).data, /<b>Tuesday<\/b>/);
  assert.equal((await app.call("GET", "/drafts")).data.length, 0);
});

test("the person panel shows their other mail, not the open one", async () => {
  await app.deliver("hello@northlight.studio", email({ from: "Priya Raman <priya@example.com>", to: "hello@northlight.studio", subject: "Wall colour", id: "wall@example.com", text: "Dark green?" }));
  const open = (await inbox()).find((t: any) => t.subject === "Wall colour");
  const { data } = await app.call("GET", `/people/priya@example.com?except=${open.id}`);
  assert.deepEqual(data.threads.map((t: any) => t.subject), ["Quote for the café sign"]);
  assert.ok(data.since);
  assert.equal((await app.call("GET", "/people")).data[0].email, "priya@example.com");
  assert.ok((await addresses()).every((a: any) => Number.isInteger(a.colour)));
});

test("sending is limited to your own active addresses", async () => {
  const r = await app.call("POST", "/send", message({ from: "ceo@bank.example", to: ["a@example.com"], subject: "x", text: "x" }));
  assert.equal(r.status, 400);
  const bad = await app.call("POST", "/send", message({ from: "hello@northlight.studio", to: ["not-an-address"], subject: "x", text: "x" }));
  assert.match(bad.data.error, /not-an-address/);
});

test("html mail can't run scripts, redirect or load remote content", async () => {
  await app.deliver("hello@northlight.studio", email({
    from: "News <news@example.com>", to: "hello@northlight.studio", subject: "Newsletter", id: "html@example.com",
    html: `<meta http-equiv="refresh" content="0;url=https://evil.example"><script>alert(1)</script><p>Hello</p><img src="https://track.example/p.gif">`,
  }));
  const thread = (await inbox()).find((t: any) => t.subject === "Newsletter");
  const m = (await app.call("GET", `/threads/${thread.id}`)).data.messages[0];
  assert.equal(m.remoteImages, 1);
  const page = await app.call("GET", `/messages/${m.id}/html`);
  assert.ok(page.data.includes("Hello") && !/<script|http-equiv/.test(page.data), page.data);
  const csp = page.headers.get("content-security-policy")!;
  assert.ok(csp.includes("sandbox") && !csp.includes("allow-scripts") && !csp.includes("https:"));
});

test("mail that fails the sender's own check goes to spam", async () => {
  await app.deliver("hello@northlight.studio", email({ from: "Bank <a@bank.example>", to: "hello@northlight.studio", subject: "Urgent", id: "spoof@example.com", text: "Pay", headers: "Authentication-Results: mx.cloudflare.net; dmarc=fail header.from=bank.example" }));
  assert.ok(!(await inbox()).some((t: any) => t.subject === "Urgent"));
  assert.equal((await inbox("spam"))[0].subject, "Urgent");
});

test("paused and unknown addresses refuse mail", async () => {
  const id = (await addresses()).find((a) => a.email.startsWith("hello"))!.id;
  await app.call("PATCH", `/addresses/${id}`, { mode: "paused" });
  const before = (await inbox()).length;
  for (const to of ["hello", "nobody"]) await app.deliver(`${to}@northlight.studio`, email({ from: "x@example.com", to: "x", subject: "No", id: `${to}-no@example.com`, text: "x" }));
  assert.equal((await inbox()).length, before);
  await app.call("PATCH", `/addresses/${id}`, { mode: "inbox" });
});

test("only conversations in Trash can be deleted for good", async () => {
  const [thread] = await inbox();
  await app.call("DELETE", "/threads", { ids: [thread.id] });
  assert.equal((await app.call("GET", `/threads/${thread.id}`)).status, 200);
  await app.call("PATCH", "/threads", { ids: [thread.id], folder: "trash" });
  await app.call("DELETE", "/threads", { ids: [thread.id] });
  assert.equal((await app.call("GET", `/threads/${thread.id}`)).status, 404);
});

test("signing in needs the password", async () => {
  app.signOut();
  assert.equal((await app.call("POST", "/login", { username: "maya", password: "wrong" })).status, 401);
  assert.equal((await app.call("POST", "/login", { username: "nobody", password: "a-long-password" })).status, 401);
  assert.equal((await app.call("POST", "/login", { username: " MAYA ", password: "a-long-password" })).status, 204);
  assert.equal((await app.call("GET", "/me")).status, 200);
  assert.equal((await app.client().call("POST", "/login", { username: "maya", password: SETUP_KEY })).status, 204);
});
