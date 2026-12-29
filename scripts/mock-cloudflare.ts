// A stand-in for the parts of Cloudflare's and the AI services' APIs that Inboxflare calls, so tests and the demo never touch a real account.
import { createServer } from "node:http";

type Rule = { id: string; name?: string; enabled: boolean; priority?: number; matchers: { type: string; field?: string; value?: string }[]; actions: { type: string; value?: string[] }[] };

const forward = (id: string, local: string): Rule => ({
  id, enabled: true, priority: 0,
  matchers: [{ type: "literal", field: "to", value: `${local}@northlight.studio` }],
  actions: [{ type: "forward", value: ["maya.okafor@gmail.com"] }],
});

export const TOKEN = "mock-token";
export const AI_KEY = "mock-ai-key";

export function mockCloudflare(port: number) {
  const zones = [
    { id: "z1", name: "northlight.studio", account: { id: "a1" }, receiving: true, sending: true },
    { id: "z2", name: "okafor.family", account: { id: "a1" }, receiving: false, sending: false },
  ];
  const rules: Rule[] = [forward("r1", "invoices"), forward("r2", "press")];
  const state = {
    rules,
    catchAll: { id: "c1", enabled: false, matchers: [{ type: "all" }], actions: [{ type: "drop" }] } as Rule,
    destinations: [{ email: "maya.okafor@gmail.com", verified: "2026-01-01" as string | null }],
    failNextWrite: false,
    asked: [] as any[], // requests to the AI model
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    let text = "";
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : {};
    const send = (result: unknown, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(status < 400 ? { success: true, result } : { success: false, errors: [{ message: result }] }));
    };
    if (url.pathname.startsWith("/v1/")) {
      const answer = (status: number, data: unknown) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(data)));
      if (req.headers.authorization !== `Bearer ${AI_KEY}`) return answer(401, { type: "error", error: { type: "authentication_error", message: "invalid key" } });
      if (url.pathname === "/v1/models") return answer(200, { data: ["gpt-example", "models/gemini-example", "text-embedding-example", "broken-example"].map((id) => ({ id })) });
      if (req.method === "GET") return answer(200, { type: "model", id: url.pathname.split("/").at(-1) });
      state.asked.push(body);
      if (body.model === "broken-example") return answer(404, { error: { message: "This is not a chat model" } });
      const chat = url.pathname === "/v1/chat/completions";
      const draft = (chat ? body.messages[0].content : body.system).startsWith("You write");
      const text = draft ? "Hi Priya,\n\nThe 21st works for us. We will be there at [time] and finish before you open.\n\nMaya" : "Priya's landlord approved the brass letters, and the signed quote is attached. She asks whether fitting on the 21st works, before the café opens at 8.";
      if (chat) return answer(200, { choices: [{ message: { role: "assistant", content: `<think>Let me see</think>\n${text}` }, finish_reason: "stop" }] });
      return answer(200, { id: "msg_1", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send("Invalid API token", 403);
    if (state.failNextWrite && req.method !== "GET") return (state.failNextWrite = false), send("Rule limit reached", 400);
    const [, scope, id, ...rest] = url.pathname.split("/");
    const path = rest.join("/");
    if (scope === "accounts") {
      if (req.method === "POST") state.destinations.push({ email: body.email, verified: null });
      return send(state.destinations);
    }
    const zone = zones.find((z) => z.id === id);
    if (!id) return send(zones);
    if (!zone) return send("Zone not found", 404);
    if (!path) return send(zone);
    if (path === "dns_records") return send(zone.id === "z2" ? [{ name: zone.name, content: "aspmx.l.google.com" }] : []);
    if (path === "email/routing") return send({ enabled: zone.receiving });
    if (path === "email/sending/subdomains") return send(zone.sending ? [{ name: zone.name, enabled: true }] : []);
    if (path === "email/routing/rules/catch_all") {
      if (req.method === "PUT") state.catchAll = { ...body, id: "c1" };
      return send(state.catchAll);
    }
    if (path === "email/routing/rules") {
      if (req.method === "POST") rules.push({ ...body, id: crypto.randomUUID() });
      return send(rules);
    }
    const at = rules.findIndex((r) => r.id === rest.at(-1));
    if (at < 0) return send("Not found", 404);
    if (req.method === "PUT") rules[at] = { ...body, id: rules[at]!.id };
    if (req.method === "DELETE") rules.splice(at, 1);
    return send({});
  });
  return new Promise<{ state: typeof state; close: () => void }>((ok) => server.listen(port, () => ok({ state, close: () => server.close() })));
}
