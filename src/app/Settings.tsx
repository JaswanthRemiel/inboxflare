import { useMutation, useQuery } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Link } from "wouter";
import { api, client, useMe } from "./api.ts";
import { ConnectAi, ConnectCloudflare, Look, People } from "./Owner.tsx";
import { setTheme, useTheme } from "./theme.ts";
import { MenuButton, Problem, useToast } from "./ui.tsx";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const iPhone = () => /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const installed = () => matchMedia("(display-mode: standalone)").matches;
const keyBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function currentSubscription() {
  return (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null;
}
async function turnOn(pushKey: string) {
  // Must be the first await after the tap, or iOS ignores the request.
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked. Allow them for Inboxflare in your device settings");
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe();
  const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) });
  try {
    await api("PUT", "/push", subscription.toJSON());
  } catch (e) {
    await subscription.unsubscribe();
    throw e;
  }
}
async function turnOff() {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await api("DELETE", "/push", { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}

export function Settings() {
  const me = useMe().data!;
  const toast = useToast();
  const theme = useTheme();
  const rename = useMutation({ mutationFn: (name: string) => api("PATCH", "/me", { name }), onSuccess: () => { toast({ text: "Saved" }); client.invalidateQueries({ queryKey: ["me"] }); } });
  const signOut = useMutation({
    mutationFn: async () => {
      if (supported()) await turnOff().catch(console.error);
      await api("POST", "/logout");
    },
    onSuccess: () => { localStorage.clear(); location.assign("/"); },
  });
  const submit = (e: FormEvent<HTMLFormElement>) => (e.preventDefault(), rename.mutate(String(new FormData(e.currentTarget).get("name"))));
  return (
    <main className="pane"><div className="page">
      <div className="page-title"><MenuButton /><h1>Settings</h1></div>
      <section className="setting">
        <div><h2>Notifications</h2><p>Know when mail arrives, on this device.</p></div>
        <Notifications pushKey={me.pushKey} />
      </section>
      <section className="setting">
        <div><h2>Appearance</h2><p>On this device.</p></div>
        <div><div className="segments" role="group" aria-label="Appearance">
          {([["system", "Automatic"], ["light", "Light"], ["dark", "Dark"]] as const).map(([t, name]) => <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>{name}</button>)}
        </div></div>
      </section>
      <section className="setting">
        <div><h2>Your name</h2><p>People see this on mail you send.</p></div>
        <form onSubmit={submit} className="inline"><input name="name" aria-label="Your name" defaultValue={me.name} maxLength={100} required /><button className="button" disabled={rename.isPending}>Save</button><Problem error={rename.error} /></form>
      </section>
      <section className="setting">
        <div><h2>Password</h2><p>You sign in as {me.username}. Changing it signs out your other devices.</p></div>
        <details><summary>Change password</summary><Password username={me.username} /></details>
      </section>
      {me.owner && (
        <>
          <section className="setting">
            <div><h2>People</h2><p>Everyone signs in on their own and sees only the addresses you share with them.</p></div>
            <People />
          </section>
          <section className="setting">
            <div><h2>Name and look</h2><p>Shown on the sign-in page, in the app and on the Home Screen.</p></div>
            <Look />
          </section>
          <section className="setting">
            <div><h2>AI help</h2><p>Summaries and reply drafts by Claude, OpenAI, Gemini or another service, paid with your own key. Off until you add one.</p></div>
            <ConnectAi ai={me.ai} />
          </section>
          <section className="setting">
            <div><h2>Setup</h2><p>Go through the setup screens again. Nothing changes until you change it.</p></div>
            <div><Link href="/setup/account" className="button">Run setup again</Link></div>
          </section>
          <section className="setting">
            <div><h2>Cloudflare</h2><p>The token that lets Inboxflare route your domains' mail.</p></div>
            {me.cloudflare ? <details><summary>Connected. Replace the token</summary><ConnectCloudflare /></details> : <ConnectCloudflare />}
          </section>
        </>
      )}
      <section className="setting shortcuts">
        <div><h2>Shortcuts</h2><p>Work anywhere except while typing.</p></div>
        <dl className="keys">
          {[["C", "Compose"], ["/", "Search"], ["J", "Older"], ["K", "Newer"], ["R", "Reply"], ["A", "Reply all"], ["F", "Forward"], ["E", "Archive"], ["#", "Trash"], ["S", "Star"], ["U", "Close the email"]].map(([k, name]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{name}</dd></div>)}
        </dl>
      </section>
      <section className="setting">
        <div><h2>This device</h2></div>
        <div><button type="button" className="button" disabled={signOut.isPending} onClick={() => signOut.mutate()}>Sign out</button><Problem error={signOut.error} /></div>
      </section>
      <footer className="colophon">
        <a className="remworks" href="https://github.com/JaswanthRemiel/inboxflare" target="_blank" rel="noopener" aria-label="Open source software by Remworks. See the source code" />
        <p>Inboxflare is free software under the AGPL-3.0 license. It is not affiliated with Cloudflare.</p>
      </footer>
    </div></main>
  );
}

function Password({ username }: { username: string }) {
  const toast = useToast();
  const save = useMutation({ mutationFn: (body: unknown) => api("PUT", "/password", body) });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    save.mutateAsync(Object.fromEntries(new FormData(form))).then(() => { form.reset(); toast({ text: "Password changed" }); }, () => {});
  };
  return (
    <form onSubmit={submit} className="stack">
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <label>Current password<input name="current" type="password" autoComplete="current-password" required /></label>
      <label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} required /><small>At least 12 characters</small></label>
      <Problem error={save.error} />
      <div><button className="button" disabled={save.isPending}>Change password</button></div>
    </form>
  );
}

function Notifications({ pushKey }: { pushKey: string | null }) {
  const toast = useToast();
  const state = useQuery({ queryKey: ["push"], queryFn: async () => !!(await currentSubscription()) && Notification.permission === "granted", enabled: supported() });
  const toggle = useMutation({ mutationFn: () => (state.data ? turnOff() : turnOn(pushKey!)), onSettled: () => state.refetch() });
  const test = useMutation({ mutationFn: () => api("POST", "/push/test"), onSuccess: () => toast({ text: "Test sent" }) });
  if (iPhone() && !installed())
    return (
      <ol className="steps">
        <li>Open this page in Safari and tap Share</li>
        <li>Choose Add to Home Screen</li>
        <li>Open Inboxflare from its new icon, come back to Settings and turn on notifications</li>
      </ol>
    );
  if (!supported() || !pushKey) return <p>This browser can't show notifications from websites.</p>;
  return (
    <div>
      <div className="actions">
        <button type="button" className={`button ${state.data ? "" : "primary"}`} disabled={toggle.isPending || state.isLoading} onClick={() => toggle.mutate()}>{state.data ? "Turn off" : "Turn on notifications"}</button>
        {state.data && <button type="button" className="button" disabled={test.isPending} onClick={() => test.mutate()}>Send a test</button>}
      </div>
      <Problem error={toggle.error ?? test.error} />
    </div>
  );
}
