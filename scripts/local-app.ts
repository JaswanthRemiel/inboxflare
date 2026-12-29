// Starts the real app in the local Workers runtime against the mock API. Used by the tests and the demo.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mockCloudflare, TOKEN } from "./mock-cloudflare.ts";

export const SETUP_KEY = "local-setup-key";

export async function startApp(port: number) {
  const dir = mkdtempSync(join(tmpdir(), "inboxflare-"));
  const apiPort = port + 1000;
  const api = await mockCloudflare(apiPort);
  const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" };
  execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", dir], { env, stdio: "pipe" });
  const vars = [`SETUP_KEY:${SETUP_KEY}`, `CF_API:http://localhost:${apiPort}`, `AI_API:http://localhost:${apiPort}`];
  const child = spawn("npx", ["wrangler", "dev", "--port", String(port), "--inspector-port", "0", "--persist-to", dir, ...vars.flatMap((v) => ["--var", v])], {
    env, stdio: ["ignore", "pipe", "pipe"], detached: true,
  });
  let log = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (log += d));
  const origin = `http://localhost:${port}`;
  /** Each client is its own browser, with its own sign-in. */
  const client = () => {
    let cookie = "";
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const form = body instanceof FormData;
      const res = await fetch(`${origin}/api${path}`, {
        method,
        headers: { Origin: origin, Cookie: cookie, ...(body && !form ? { "Content-Type": "application/json" } : {}), ...headers },
        body: form ? body : body ? JSON.stringify(body) : undefined,
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0]!;
      const text = await res.text();
      let data: any = text;
      try { data = JSON.parse(text); } catch {}
      return { status: res.status, data, headers: res.headers };
    };
    return { call, signOut: () => (cookie = "") };
  };
  const first = client();
  /** Claims the app and connects it to the pretend Cloudflare. */
  const setUp = async (name: string, username: string, password: string) => {
    const steps = [await first.call("POST", "/setup", { key: SETUP_KEY, name, username, password }), await first.call("PUT", "/settings/cloudflare", { token: TOKEN }), await first.call("DELETE", "/settings/onboarding")];
    for (const s of steps) if (s.status !== 204) throw new Error(JSON.stringify(s.data));
  };
  /** Hands the Worker a raw email the way Email Routing would. */
  const deliver = async (to: string, raw: string, from = "sender@example.com") => {
    const q = new URLSearchParams({ from, to });
    const res = await fetch(`${origin}/cdn-cgi/handler/email?${q}`, { method: "POST", body: raw.replace(/\r?\n/g, "\r\n") });
    return { status: res.status, text: await res.text() };
  };
  /** Changes the local database directly, for things no request can do, such as making mail older. */
  const sql = (command: string) => execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", dir, "--command", command], { env, stdio: "pipe" });
  const stop = () => {
    try { process.kill(-child.pid!); } catch {}
    api.close();
    rmSync(dir, { recursive: true, force: true });
  };
  for (let i = 0; ; i++) {
    if (await fetch(`${origin}/api/state`).then((r) => r.ok, () => false)) break;
    if (i > 100 || child.exitCode !== null) { stop(); throw new Error(`The app did not start:\n${log}`); }
    await new Promise((r) => setTimeout(r, 200));
  }
  return { origin, ...first, client, setUp, deliver, sql, stop, api: api.state, log: () => log };
}

type Mail = { from: string; to: string; subject: string; id: string; text?: string; html?: string; headers?: string; files?: { name: string; type: string; data: Uint8Array }[] };
export const email = (o: Mail) => {
  const body = `Content-Type: ${o.html ? "text/html" : "text/plain"}; charset=utf-8\n\n${o.html ?? o.text ?? ""}\n`;
  const files = (o.files ?? []).map((f) => `--cut\nContent-Type: ${f.type}\nContent-Transfer-Encoding: base64\nContent-Disposition: attachment; filename="${f.name}"\n\n${Buffer.from(f.data).toString("base64").replace(/.{76}/g, "$&\n")}\n`);
  return `${o.headers ? `${o.headers}\n` : ""}From: ${o.from}
To: ${o.to}
Subject: ${o.subject}
Message-ID: <${o.id}>
Date: ${new Date().toUTCString()}
MIME-Version: 1.0
${files.length ? `Content-Type: multipart/mixed; boundary=cut\n\n--cut\n${body}${files.join("")}--cut--\n` : body}`;
};
