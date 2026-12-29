import { useMutation } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { api, ApiError, client, useMe, useSite } from "./api.ts";
import { Claim, Join, Setup } from "./Setup.tsx";
import { Mark, Problem } from "./ui.tsx";

export function Gate({ children }: { children: ReactNode }) {
  const me = useMe();
  const site = useSite();
  const [path] = useLocation();
  const brand = site.data?.brand;
  useEffect(() => {
    if (!brand) return;
    document.documentElement.dataset.accent = brand.colour;
    document.title = brand.name;
    document.querySelector<HTMLMetaElement>("meta[name=apple-mobile-web-app-title]")!.content = brand.name;
  }, [brand]);
  const [invite, setInvite] = useState(() => (location.pathname === "/join" ? location.hash.slice(1) : ""));
  const error = site.error ?? (me.error instanceof ApiError && me.error.status === 401 ? null : me.error);
  if (error) return <main className="door"><Problem error={error} /><button type="button" className="button" onClick={() => { site.refetch(); me.refetch(); }}>Try again</button></main>;
  if (!site.data) return <main className="door" />;
  // Before the wait for who is signed in, which joining changes: the welcome has a second screen after it.
  if (invite) return <Join token={invite} leave={() => { history.replaceState(null, "", "/"); setInvite(""); }} />;
  if (me.isLoading) return <main className="door" />;
  if (!site.data.ready) return <Claim canSetUp={site.data.canSetUp} />;
  if (!me.data) return <Door brand={site.data.brand} />;
  if (me.data.owner && (me.data.onboarding || path.split("/")[1] === "setup")) return <Setup />;
  return children;
}

function Door({ brand }: { brand: { name: string } }) {
  const enter = useMutation({ mutationFn: (body: Record<string, FormDataEntryValue>) => api("POST", "/login", body), onSuccess: () => client.resetQueries() });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    enter.mutate(Object.fromEntries(new FormData(e.currentTarget)));
  };
  return (
    <main className="door">
      <form onSubmit={submit}>
        <div className="brand"><Mark /><span>{brand.name}</span></div>
        <h1>Sign in</h1>
        <label>Username<input name="username" autoComplete="username" autoCapitalize="off" autoCorrect="off" spellCheck={false} required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <Problem error={enter.error} />
        <button className="button primary" disabled={enter.isPending}>Sign in</button>
        <small>Forgot your password? The owner can send you a new link. The owner can sign in with the setup key instead.</small>
      </form>
    </main>
  );
}
