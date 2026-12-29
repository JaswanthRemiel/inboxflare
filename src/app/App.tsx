import { Archive, AtSign, File, Inbox, OctagonAlert, Send, Settings as Cog, SquarePen, Star, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, Route, Switch, useLocation, useSearchParams } from "wouter";
import { Addresses } from "./Addresses.tsx";
import { type Draft, refreshMail, useAddresses, useCounts, useMe, useSite, type View } from "./api.ts";
import { blankDraft, Compose, savedDraft } from "./Compose.tsx";
import { Drafts } from "./Drafts.tsx";
import { Gate } from "./Gate.tsx";
import { Mail } from "./Mail.tsx";
import { Settings } from "./Settings.tsx";
import { domainOf, icon, IconButton, localOf, Mark, ShellContext, Tag, Toasts, useKeys, useShell } from "./ui.tsx";

export const FOLDERS: { view: View | "drafts"; name: string; Icon: typeof Inbox }[] = [
  { view: "inbox", name: "Inbox", Icon: Inbox },
  { view: "starred", name: "Starred", Icon: Star },
  { view: "sent", name: "Sent", Icon: Send },
  { view: "drafts", name: "Drafts", Icon: File },
  { view: "archive", name: "Archive", Icon: Archive },
  { view: "spam", name: "Spam", Icon: OctagonAlert },
  { view: "trash", name: "Trash", Icon: Trash2 },
];

export const App = () => (
  <Toasts>
    <Gate>
      <Shell />
    </Gate>
  </Toasts>
);

function Shell() {
  const me = useMe().data!;
  const [draft, setDraft] = useState<Draft | null>(savedDraft);
  const [drawer, setDrawer] = useState(false);
  const [path, go] = useLocation();
  const shell = useMemo(() => ({ menu: () => setDrawer((d) => !d), compose: (d?: Draft) => setDraft((now) => d ?? now ?? blankDraft()) }), []);
  useKeys({ c: () => shell.compose(), ...(drawer && { Escape: () => setDrawer(false) }) });

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(console.error);
    const on = (e: MessageEvent) => {
      refreshMail();
      if (e.data.type === "open") go(e.data.url);
    };
    navigator.serviceWorker.addEventListener("message", on);
    return () => navigator.serviceWorker.removeEventListener("message", on);
  }, [go]);

  const [, page, id] = path.split("/");
  const isMail = page !== "addresses" && page !== "settings";
  return (
    <ShellContext value={shell}>
      <div className="shell" data-drawer={drawer ? "" : undefined} data-reading={isMail && id ? "" : undefined}>
        {drawer && <div className="scrim" onClick={() => setDrawer(false)} />}
        <Sidebar close={() => setDrawer(false)} />
        <Switch>
          {me.owner && <Route path="/addresses"><Addresses /></Route>}
          <Route path="/settings"><Settings /></Route>
          <Route path="/drafts"><Drafts /></Route>
          <Route path="/mail/:id">{({ id }) => <Mail view="inbox" id={id} />}</Route>
          <Route path="/:view?/:id?">{({ view, id }) => <Mail view={(FOLDERS.find((f) => f.view === view)?.view ?? "inbox") as View} id={id} />}</Route>
        </Switch>
        {isMail && !id && <Dock />}
        {draft && <Compose key={draft.id} draft={draft} close={() => setDraft((d) => (d?.id === draft.id ? null : d))} />}
      </div>
    </ShellContext>
  );
}

/** The phone's bottom bar. */
function Dock() {
  const { compose } = useShell();
  const owner = useMe().data!.owner;
  const counts = useCounts();
  return (
    <div className="dock">
      {owner ? <Link href="/addresses" className="icon-button" aria-label="Addresses"><AtSign {...icon} /></Link> : <Link href="/settings" className="icon-button" aria-label="Settings"><Cog {...icon} /></Link>}
      <p>{counts.data?.inbox ?? 0} unread<br />{counts.error ? "Can't reach the server" : "Updated just now"}</p>
      <IconButton label="New email" onClick={() => compose()}><SquarePen {...icon} /></IconButton>
    </div>
  );
}

function Sidebar({ close }: { close: () => void }) {
  const [path] = useLocation();
  const [search] = useSearchParams();
  const counts = useCounts().data;
  const addresses = (useAddresses().data ?? []).filter((a) => a.mine && !a.email.startsWith("*@"));
  const owner = useMe().data!.owner;
  const site = useSite().data!.brand.name;
  const unread = counts?.inbox ?? 0;
  useEffect(() => {
    document.title = unread ? `${site} (${unread})` : site;
    if (counts) navigator.setAppBadge?.(unread).catch(() => {});
  }, [counts, unread, site]);

  const picked = search.get("a");
  const current = path.split("/")[1] || "inbox";
  const number = { inbox: unread, spam: counts?.spam, drafts: counts?.drafts } as Record<string, number | undefined>;
  const here = (on: boolean) => (on ? "page" : undefined);
  return (
    <aside className="sidebar" onClick={(e) => (e.target as HTMLElement).closest("a") && close()}>
      <Link href="/" className="brand"><Mark /><span>{site}</span></Link>
      <nav aria-label="Folders">
        {FOLDERS.map(({ view, name, Icon }) => (
          <Link key={view} href={view === "inbox" ? "/" : `/${view}`} aria-current={here(!picked && !search.get("q") && (current === view || (current === "mail" && view === "inbox")))}>
            <Icon {...icon} size={17} /><span>{name}</span>{!!number[view] && <em>{number[view]}</em>}
          </Link>
        ))}
      </nav>
      {[...new Set(addresses.map((a) => domainOf(a.email)))].map((domain) => (
        <nav key={domain} aria-label={domain}>
          <h2>{domain}</h2>
          {addresses.filter((a) => domainOf(a.email) === domain).map((a) => (
            <Link key={a.id} href={`/?a=${encodeURIComponent(a.email)}`} title={a.email} aria-current={here(picked === a.email)}>
              <Tag email={a.email} /><span>{localOf(a.email)}</span>{a.unread > 0 && <em>{a.unread}</em>}
            </Link>
          ))}
        </nav>
      ))}
      <nav className="sidebar-end" aria-label="Setup">
        {owner && <Link href="/addresses" aria-current={here(current === "addresses")}><AtSign {...icon} size={17} /><span>Manage addresses</span></Link>}
        <Link href="/settings" aria-current={here(current === "settings")}><Cog {...icon} size={17} /><span>Settings</span></Link>
      </nav>
    </aside>
  );
}
