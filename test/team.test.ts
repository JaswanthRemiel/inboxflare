// Two people, one Inboxflare: what each may see, through every way there is to ask.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { email, SETUP_KEY, startApp } from "../scripts/local-app.ts";
import { AI_KEY } from "../scripts/mock-cloudflare.ts";

let app: Awaited<ReturnType<typeof startApp>>;
let ines: ReturnType<typeof app.client>;
const ids: Record<string, string> = {}; // addresses and people by name
const password = "a-long-password";
const D = "northlight.studio";

const add = async (local: string, people?: string[]) => (ids[local] = (await app.call("POST", "/addresses", { zoneId: "z1", local, mode: "inbox", people })).data.id);
const invite = async (name: string, addresses: string[] = []) => {
  const { data, status } = await app.call("POST", "/team", { name, username: name, addresses });
  assert.equal(status, 201, JSON.stringify(data));
  ids[name] = (await app.call("GET", "/team")).data.find((u: any) => u.username === name.toLowerCase()).id;
  return data.link.split("#")[1] as string;
};
const get = async (who: { call: typeof app.call }, path: string) => (await who.call("GET", path)).data;
const subjects = async (who: { call: typeof app.call }, q = "view=inbox") => (await get(who, `/threads?${q}`)).threads.map((t: any) => t.subject).sort();
const deliver = (local: string, subject: string, more = {}) =>
  app.deliver(`${local}@${D}`, email({ from: "Priya <priya@example.com>", to: `${local}@${D}`, subject, id: `${subject.replace(/\W/g, "")}@example.com`, text: `About ${subject}`, ...more }));
const form = (o: object) => {
  const f = new FormData();
  f.set("message", JSON.stringify({ to: ["x@example.com"], cc: [], bcc: [], subject: "Hi", text: "Hi", ...o }));
  return f;
};

before(async () => {
  app = await startApp(5293);
  await app.setUp("Maya", "maya", password);
  await add("hello");
  await add("jobs");
  const token = await invite("Ines", [ids.jobs!]);
  ines = app.client();
  assert.equal((await ines.call("POST", "/join", { token, password })).status, 204);
  await deliver("hello", "Private plan", { files: [{ name: "plan.txt", type: "text/plain", data: Buffer.from("secret") }] });
  await deliver("jobs", "Shared application");
});
after(() => app?.stop());

test("an invitation works once and shows who it is for", async () => {
  const token = await invite("Sam");
  const sam = app.client();
  assert.deepEqual((await sam.call("POST", "/join", { token })).data, { name: "Sam", username: "sam", first: true, owner: "Maya", addresses: [] });
  for (const guess of ["", SETUP_KEY]) assert.equal((await sam.call("POST", "/login", { username: "sam", password: guess })).status, 401);
  assert.equal((await sam.call("POST", "/join", { token, password: "short" })).status, 400);
  assert.equal((await sam.call("POST", "/join", { token, password })).status, 204);
  assert.equal((await app.client().call("POST", "/join", { token, password: "another-long-one" })).status, 404);
  assert.deepEqual(await subjects(sam), []);
  assert.equal((await app.call("POST", "/team", { name: "Sam", username: "SAM" })).status, 409);
});

test("people see only the addresses they were given", async () => {
  assert.deepEqual(await subjects(app), ["Private plan", "Shared application"]);
  assert.deepEqual(await subjects(ines), ["Shared application"]);
  assert.deepEqual(await subjects(ines, "q=plan"), []);
  assert.deepEqual(await subjects(ines, `address=hello@${D}`), []);
  assert.deepEqual((await get(ines, "/addresses")).map((a: any) => a.email), [`jobs@${D}`]);
  assert.equal((await get(ines, "/counts")).inbox, 1);
  assert.equal((await get(app, "/counts")).inbox, 2);
});

test("knowing an id does not open someone else's mail", async () => {
  const hidden = (await get(app, "/threads")).threads.find((t: any) => t.subject === "Private plan");
  const full = await get(app, `/threads/${hidden.id}`);
  const [message] = full.messages;
  const file = message.files[0].id;
  assert.equal(await get(app, `/files/${file}`), "secret");
  const saved = await app.call("PUT", "/settings/ai", { service: "anthropic", key: AI_KEY });
  assert.equal(saved.status, 204, JSON.stringify(saved.data) + app.log().slice(-1500));
  const asked = app.api.asked.length;
  for (const [method, path, body] of [
    ["GET", `/threads/${hidden.id}`], ["GET", `/messages/${message.id}/html`], ["GET", `/messages/${message.id}/original`], ["GET", `/files/${file}`],
    ["POST", `/threads/${hidden.id}/summary`, {}], ["POST", `/threads/${hidden.id}/draft`, {}],
    ["POST", "/send", form({ from: `jobs@${D}`, forwardFiles: [file] })],
  ] as const) assert.equal((await ines.call(method, path, body)).status, 404, `${method} ${path}`);
  assert.equal(app.api.asked.length, asked);
  assert.equal((await ines.call("POST", "/send", form({ from: `hello@${D}` }))).status, 400);

  await ines.call("PATCH", "/threads", { ids: [hidden.id], folder: "trash", unread: false });
  await ines.call("DELETE", "/threads", { ids: [hidden.id] });
  const now = await get(app, `/threads/${hidden.id}`);
  assert.deepEqual([now.folder, now.unread], ["inbox", 1]);
  await app.call("PATCH", "/threads", { ids: [hidden.id], folder: "trash" });
  await ines.call("DELETE", "/threads", { ids: [hidden.id] });
  assert.equal((await app.call("GET", `/threads/${hidden.id}`)).status, 200);
  await app.call("PATCH", "/threads", { ids: [hidden.id], folder: "inbox" });

  // A reply that names a message they can't read starts its own conversation instead of joining that one.
  const sent = await ines.call("POST", "/send", form({ from: `jobs@${D}`, replyTo: message.id }));
  assert.equal(sent.status, 201);
  assert.notEqual(sent.data.threadId, hidden.id);

  const person = await get(ines, "/people/priya@example.com");
  assert.deepEqual([person.threads.map((t: any) => t.subject), person.files], [["Shared application"], []]);
  await deliver("hello", "From a stranger", { from: "Zoe <zoe@example.com>" });
  assert.deepEqual((await get(ines, "/people")).map((p: any) => p.email), ["priya@example.com"]);
  assert.equal((await get(ines, "/people/zoe@example.com")).since, null);
});

test("drafts belong to who wrote them", async () => {
  await app.call("PUT", "/drafts/draft-owner", { subject: "Mine" });
  await ines.call("PUT", "/drafts/draft-owner", { subject: "Taken over" });
  await ines.call("DELETE", "/drafts/draft-owner");
  assert.deepEqual((await get(app, "/drafts")).map((d: any) => d.subject), ["Mine"]);
  assert.deepEqual(await get(ines, "/drafts"), []);
  assert.equal((await get(ines, "/counts")).drafts, 0);
});

test("only the owner manages addresses, people and settings", async () => {
  for (const [method, path, body] of [
    ["GET", "/addresses/domains"], ["GET", "/addresses/destinations"], ["POST", "/addresses", { zoneId: "z1", local: "mine" }], ["PATCH", `/addresses/${ids.hello}`, { mode: "inbox", people: [ids.Ines] }],
    ["DELETE", `/addresses/${ids.hello}`], ["POST", `/addresses/${ids.hello}/repair`], ["POST", "/addresses/domains/z1/receiving"],
    ["GET", "/team"], ["POST", "/team", { name: "Eve", username: "eve" }], ["POST", `/team/${ids.Sam}/link`], ["DELETE", `/team/${ids.Sam}`],
    ["PUT", "/settings/brand", new FormData()], ["PUT", "/settings/cloudflare", { token: "x" }], ["PUT", "/settings/ai", { key: "x" }], ["DELETE", "/settings/ai"], ["POST", "/settings/ai/models", { service: "openai", key: "x" }],
  ] as const) assert.equal((await ines.call(method, path, body)).status, 403, `${method} ${path}`);
});

test("sharing an address gives its earlier mail, and stopping takes it away", async () => {
  const share = (people: string[]) => app.call("PATCH", `/addresses/${ids.hello}`, { mode: "inbox", people });
  const maya = (await get(app, "/me")).id;
  await share([maya, ids.Ines!]);
  assert.ok((await subjects(ines)).includes("Private plan"));
  await share([maya]);
  assert.ok(!(await subjects(ines)).includes("Private plan"));
  assert.equal((await share([])).status, 400);
});

test("the catch-all and an address of its own keep their mail apart", async () => {
  await add("*", [ids.Ines!]);
  await deliver("sales", "Before", { id: "before@example.com" });
  assert.ok((await subjects(ines)).includes("Before"));
  assert.ok(!(await subjects(app)).includes("Before")); // the owner reads only what they are listed for
  await add("sales");
  // The answer belongs to whoever reads sales@ now, not to the old conversation's readers.
  await deliver("sales", "Re: Before", { headers: "In-Reply-To: <before@example.com>" });
  assert.ok((await subjects(app)).includes("Re: Before"));
  assert.ok(!(await subjects(ines)).includes("Re: Before"));
  assert.equal((await ines.call("POST", "/send", form({ from: `sales@${D}` }))).status, 400);
});

test("a new password link signs the person out everywhere", async () => {
  const { data } = await app.call("POST", `/team/${ids.Ines}/link`);
  assert.equal((await ines.call("GET", "/me")).status, 200);
  const fresh = app.client();
  assert.equal((await fresh.call("POST", "/join", { token: data.link.split("#")[1], password: "a-different-password" })).status, 204);
  assert.equal((await ines.call("GET", "/me")).status, 401);
  ines = fresh;
  assert.equal((await app.call("POST", `/team/${(await get(app, "/me")).id}/link`)).status, 404); // never for the owner
});

test("changing your own password needs the current one", async () => {
  assert.equal((await ines.call("PUT", "/password", { current: "wrong", password: "yet-another-password" })).status, 403);
  assert.equal((await ines.call("PUT", "/password", { current: "a-different-password", password: "yet-another-password" })).status, 204);
  assert.equal((await ines.call("GET", "/me")).status, 200);
});

test("removing a person or an address leaves the mail with the owner", async () => {
  await app.call("DELETE", `/team/${ids.Ines}`);
  assert.equal((await ines.call("GET", "/me")).status, 401);
  assert.ok((await subjects(app)).includes("Before")); // only Ines read the catch-all
  await app.call("DELETE", `/addresses/${ids.hello}`);
  assert.ok((await subjects(app)).includes("Private plan"));
  assert.equal((await app.call("DELETE", `/team/${(await get(app, "/me")).id}`)).status, 404);
});

test("AI help reads the conversation only when asked, with the owner's key", async () => {
  assert.equal((await app.call("PUT", "/settings/ai", { service: "anthropic", key: "wrong" })).status, 400);
  const [thread] = (await get(app, `/threads?address=jobs@${D}`)).threads;
  const { data } = await app.call("POST", `/threads/${thread.id}/draft`, { note: "Say yes" });
  assert.match(data.text, /^Hi Priya/);
  const asked = app.api.asked.at(-1);
  assert.match(asked.messages[0].content, /About Shared application[\s\S]*Say yes/);
  assert.equal((await app.call("DELETE", "/settings/ai")).status, 204);
  assert.equal((await app.call("POST", `/threads/${thread.id}/draft`, {})).status, 409);
});

test("another AI service works with its own key and model", async () => {
  const post = (path: string, body: object) => app.call("POST", path, body);
  const openai = { service: "openai", key: AI_KEY };
  assert.equal((await post("/settings/ai/models", { ...openai, key: "wrong" })).status, 502);
  assert.deepEqual((await post("/settings/ai/models", openai)).data.models, ["broken-example", "gemini-example", "gpt-example"]);
  assert.equal((await app.call("PUT", "/settings/ai", openai)).status, 400); // no model
  const refused = await app.call("PUT", "/settings/ai", { ...openai, model: "broken-example" });
  assert.match(refused.data.error, /not a chat model/);
  for (const url of ["http://ai.example/v1", "nonsense", ""]) assert.equal((await app.call("PUT", "/settings/ai", { ...openai, service: "other", url, model: "m" })).status, 400, url);
  assert.equal((await get(app, "/me")).ai, null);

  assert.equal((await app.call("PUT", "/settings/ai", { ...openai, service: "other", url: "https://ai.example/v1/chat/completions", model: "gpt-example" })).status, 204);
  assert.deepEqual((await get(app, "/me")).ai, { by: "gpt-example", company: "ai.example" });
  const [thread] = (await get(app, `/threads?address=jobs@${D}`)).threads;
  const { data } = await post(`/threads/${thread.id}/draft`, { note: "Say yes" });
  assert.match(data.text, /^Hi Priya/); // without the model's thinking
  assert.match(app.api.asked.at(-1).messages[1].content, /Say yes/);
  assert.equal((await app.call("DELETE", "/settings/ai")).status, 204);
});

test("your name, colour and icon replace Inboxflare's", async () => {
  const brand = (o: Record<string, string | File>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return app.call("PUT", "/settings/brand", f);
  };
  const png = new File([Buffer.from("89504e470d0a1a0a00", "hex")], "icon.png");
  const before = await get(app, "/icon/192");
  assert.equal((await brand({ name: "Northlight", colour: "green", icon: new File(["<svg onload=alert(1)>"], "x.png") })).status, 400);
  assert.equal((await brand({ name: "Northlight", colour: "url(x)" })).status, 400);
  assert.equal((await brand({ name: "Northlight", colour: "green", icon: png })).status, 204);
  const visitor = app.client();
  const { brand: now } = await get(visitor, "/state");
  assert.deepEqual([now.name, now.colour, now.icon > 0], ["Northlight", "green", true]);
  assert.equal((await get(visitor, "/manifest.webmanifest")).name, "Northlight");
  assert.notEqual(await get(visitor, "/icon/192"), before);
  await brand({ name: "Northlight", colour: "green", icon: "none" });
  assert.equal(await get(visitor, "/icon/192"), before);
});
