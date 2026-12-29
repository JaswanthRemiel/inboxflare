import { type Device, encrypt, vapidHeader } from "./webpush.ts";

export type Notice = { title: string; body: string; url: string; tag: string; unread: number };

/** Tells one person, on all their devices. Returns how many devices accepted the notice. Never throws: a push must not make received mail fail. */
export async function notify(env: Env, userId: string, notice: Notice): Promise<number> {
  try {
    const [vapid, site, { results }] = await Promise.all([
      env.DB.prepare("SELECT value FROM settings WHERE key = 'vapid'").first<string>("value"),
      env.DB.prepare("SELECT value FROM settings WHERE key = 'site'").first<string>("value"),
      env.DB.prepare("SELECT d.endpoint, d.p256dh, d.auth FROM push_devices d JOIN sessions s ON s.id = d.session_id WHERE s.user_id = ? AND s.expires_at > ?")
        .bind(userId, Date.now())
        .all<Device>(),
    ]);
    if (!vapid || !site) return 0;
    const sent = await Promise.allSettled(
      results.map(async (device) => {
        const res = await fetch(device.endpoint, {
          method: "POST",
          body: await encrypt(JSON.stringify(notice), device),
          headers: {
            Authorization: await vapidHeader(JSON.parse(vapid), device.endpoint, site),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: "86400",
            Urgency: "high",
          },
        });
        if (res.status === 404 || res.status === 410) await env.DB.prepare("DELETE FROM push_devices WHERE endpoint = ?").bind(device.endpoint).run();
        if (!res.ok) throw new Error(`${new URL(device.endpoint).hostname} answered ${res.status}`);
      }),
    );
    for (const s of sent) if (s.status === "rejected") console.error("push failed", s.reason);
    return sent.filter((s) => s.status === "fulfilled").length;
  } catch (error) {
    console.error("push failed", error);
    return 0;
  }
}
