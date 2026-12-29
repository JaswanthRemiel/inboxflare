// The first-run screens: one step on the left, and the inbox filling in on the right.
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, ExternalLink, Plus, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { isLocalPart, leastUsed } from "../worker/lib.ts";
import { DomainNotices } from "./Addresses.tsx";
import { api, client, refreshAddresses, useAddresses, useDomains, useMe, useSite, useTeam } from "./api.ts";
import { FOLDERS } from "./App.tsx";
import { IconChoice, NEEDS, refresh, ShareLink, Swatches, TOKEN_PAGE, useSaveBrand } from "./Owner.tsx";
import { setTheme, useTheme } from "./theme.ts";
import { domainOf, icon, localOf, Mark, Problem, small } from "./ui.tsx";

const STEPS = ["account", "cloudflare", "addresses", "look", "people", "ai"];
const names = new Intl.ListFormat("en");
const list = (emails: string[]) => names.format(emails.map((e) => (e.startsWith("*@") ? `everything else ${e.slice(1)}` : e)));

type FrameProps = {
  title: string; lede: ReactNode; at?: number; of?: number; back?: string; skip?: { label: string; go: () => void }; go: string; busy?: boolean;
  submit: (form: FormData) => void; preview: ReactNode; close?: boolean; children?: ReactNode;
};
function Frame({ title, lede, at, of = STEPS.length, back, skip, go, busy, submit, preview, close, children }: FrameProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const send = (e: FormEvent<HTMLFormElement>) => (e.preventDefault(), submit(new FormData(e.currentTarget)));
  return (
    <main className="setup">
      <div className="setup-window">
        <form onSubmit={send}>
          <div className="setup-step">
            <h1 ref={heading} tabIndex={-1}>{title}</h1>
            <p className="lede">{lede}</p>
            {children}
          </div>
          <footer>
            {back && <Link href={back} className="button">Back</Link>}
            {at ? <div className="progress" role="img" aria-label={`Step ${at} of ${of}`}>{Array.from({ length: of }, (_, i) => <i key={i} data-state={i + 1 < at ? "done" : i + 1 === at ? "now" : undefined} />)}</div> : <span className="gap" />}
            {skip && <button type="button" className="button plain" onClick={skip.go}>{skip.label}</button>}
            <button className="button primary" disabled={busy}>{go}</button>
          </footer>
        </form>
        <aside aria-label="Preview">{preview}</aside>
        {close && <Link href="/settings" className="icon-button" aria-label="Leave setup" title="Leave setup"><X {...icon} /></Link>}
      </div>
    </main>
  );
}

type Shown = { email: string; colour: number };
/** A picture of the app, so nothing in it can be clicked or read out. */
function Preview({ caption = "Your inbox so far", title = "Your inbox", text, name, shown = [], fresh = [] }: { caption?: string; title?: string; text: string; name?: string; shown?: Shown[]; fresh?: Shown[] }) {
  const brand = useSite().data!.brand;
  const all = [...shown, ...fresh].filter((a) => !a.email.startsWith("*@"));
  return (
    <>
      <p className="caption">{caption}</p>
      <div className="mini" inert>
        <div className="sidebar">
          <div className="brand"><Mark /><span>{name || brand.name}</span></div>
          <nav>{FOLDERS.map(({ view, name, Icon }) => <a key={view} aria-current={view === "inbox" ? "page" : undefined}><Icon {...icon} size={17} /><span>{name}</span></a>)}</nav>
          {[...new Set(all.map((a) => domainOf(a.email)))].map((domain) => (
            <nav key={domain}>
              <h2>{domain}</h2>
              {all.filter((a) => domainOf(a.email) === domain).map((a) => <a key={a.email} data-new={fresh.includes(a) ? "" : undefined}><span className="tag" style={{ background: `var(--tag-${a.colour})` }} /><span>{localOf(a.email)}</span></a>)}
            </nav>
          ))}
        </div>
        <div className="mini-mail"><h2>{title}</h2><p>{text}</p></div>
      </div>
    </>
  );
}

const NewPassword = ({ label = "Password" }) => <label>{label}<input name="password" type="password" autoComplete="new-password" minLength={12} required /><small>At least 12 characters</small></label>;
const YourName = ({ name }: { name?: string }) => <label>Your name<input name="name" autoComplete="name" defaultValue={name} maxLength={100} required /><small>People see this on mail you send</small></label>;

/** Nobody owns this Inboxflare yet. */
export function Claim({ canSetUp }: { canSetUp: boolean }) {
  const claim = useMutation({
    mutationFn: (form: FormData) => api("POST", "/setup", Object.fromEntries(form)),
    onSuccess: () => { history.replaceState(null, "", "/setup/cloudflare"); return client.resetQueries(); },
  });
  return (
    <Frame title="Set up your mail" lede="Read and answer mail for your own domains in one place. Once you have an account you can stop at any point and come back." at={1} go="Continue" busy={claim.isPending} submit={claim.mutate} preview={<Preview text="It fills in here as you go." />}>
      <div className="stack">
        {!canSetUp && <p className="problem">Set the SETUP_KEY secret on your Worker first, with at least 12 characters. The README shows how.</p>}
        <label>Setup key<input name="key" type="password" autoComplete="off" required /><small>The one you chose when you put Inboxflare online</small></label>
        <YourName />
        <div className="pair">
          <label>Username<input name="username" autoComplete="username" autoCapitalize="off" autoCorrect="off" spellCheck={false} required /></label>
          <NewPassword />
        </div>
        <Problem error={claim.error} />
      </div>
    </Frame>
  );
}

type StepProps = { next: () => void; close: boolean };

export function Setup() {
  const me = useMe().data!;
  const mine = useAddresses();
  const [path, go] = useLocation();
  const asked = path.split("/")[2] ?? "";
  if (mine.isLoading) return <main className="setup" />;
  // Coming back later picks up at the first thing still missing.
  const first = !me.cloudflare ? "cloudflare" : !mine.data?.length ? "addresses" : "look";
  const step = asked === "ready" || STEPS.includes(asked) ? asked : first;
  const props = { next: () => go(`/setup/${STEPS[STEPS.indexOf(step) + 1] ?? "ready"}`), close: !me.onboarding };
  switch (step) {
    case "account": return <Account {...props} />;
    case "cloudflare": return <Cloudflare {...props} />;
    case "addresses": return <Choose {...props} />;
    case "look": return <LookStep {...props} />;
    case "people": return <PeopleStep {...props} />;
    case "ai": return <AiStep {...props} />;
    default: return <Ready />;
  }
}

const saveName = async (name: FormDataEntryValue | null, before: string) => {
  if (name === before) return;
  await api("PATCH", "/me", { name });
  await refresh("me");
};

function Account({ next, close }: StepProps) {
  const me = useMe().data!;
  const here = useAddresses().data;
  const save = useMutation({ mutationFn: (form: FormData) => saveName(form.get("name"), me.name), onSuccess: next });
  return (
    <Frame title="Your account" lede={`You sign in as ${me.username}. Your password can be changed in Settings.`} at={1} go="Continue" busy={save.isPending} submit={save.mutate} close={close} preview={<Preview shown={here} text="Nothing changes until you change it." />}>
      <div className="stack"><YourName name={me.name} /><Problem error={save.error} /></div>
    </Frame>
  );
}

const Permissions = () => (
  <div className="permissions">
    <h2>Your token needs these six</h2>
    <p className="muted">Cloudflare should fill in the first three. Add the other three yourself.</p>
    <ul>{NEEDS.map(([scope, name, access], i) => <li key={name}><span>{scope}</span><strong>{name}</strong><span>{access}</span>{i < 3 ? <Check {...small} /> : <Plus {...small} />}</li>)}</ul>
  </div>
);

function Cloudflare({ next, close }: StepProps) {
  const { cloudflare } = useMe().data!;
  const here = useAddresses().data;
  const [, go] = useLocation();
  const [again, setAgain] = useState(false);
  const domains = useDomains(cloudflare);
  const connect = useMutation({
    mutationFn: (form: FormData) => api("PUT", "/settings/cloudflare", { token: form.get("token") }).then(() => Promise.all([refresh("me"), refreshAddresses()])),
    onSuccess: next,
  });
  const asking = !cloudflare || again;
  return (
    <Frame
      title="Connect Cloudflare" lede="Your domains and their mail live there. A token lets Inboxflare find them and bring the mail here."
      at={2} back="/setup/account" close={close} busy={connect.isPending} submit={(form) => (asking ? connect.mutate(form) : next())}
      go={!asking ? "Continue" : connect.isPending ? "Checking" : "Connect"} skip={asking ? { label: "Not now", go: () => (cloudflare ? setAgain(false) : go("/setup/look")) } : undefined}
      preview={asking ? <Permissions /> : <Preview shown={here} text="Nothing changes until you change it." />}
    >
      {asking ? (
        <ol className="numbered">
          <li><div>Open the token page at Cloudflare<br /><a className="button" href={TOKEN_PAGE} target="_blank" rel="noreferrer">Open Cloudflare <ExternalLink {...small} /></a></div></li>
          <li><div>Add the three permissions that are missing<Permissions /></div></li>
          <li><div>Choose your domains under Zone Resources, then create the token</div></li>
          <li className="stack"><label>Paste the token here<input name="token" type="password" autoComplete="off" required /><small>Kept encrypted and never shown again</small></label><Problem error={connect.error} /></li>
        </ol>
      ) : (
        <Done title="Connected" text={domains.data ? names.format(domains.data.map((d) => d.name)) || "The token covers no domains" : domains.error ? domains.error.message : "Asking Cloudflare for your domains"} button="Use another token" onClick={() => setAgain(true)} />
      )}
    </Frame>
  );
}

const Done = ({ title, text, button, onClick }: { title: string; text: string; button?: string; onClick?: () => void }) => (
  <div className="done"><Check {...icon} /><div><strong>{title}</strong><p className="muted">{text}</p></div>{button && <button type="button" className="button" onClick={onClick}>{button}</button>}</div>
);

function Choose({ next, close }: StepProps) {
  const { cloudflare } = useMe().data!;
  const here = useAddresses().data ?? [];
  const domains = useDomains(cloudflare);
  const [picked, setPicked] = useState("");
  const [wanted, setWanted] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState("");
  const all = domains.data ?? [];
  const domain = all.find((d) => d.name === picked) ?? all.find((d) => d.receiving) ?? all[0];
  const toggle = (email: string) => setWanted((w) => (w.includes(email) ? w.filter((e) => e !== email) : [...w, email]));
  const moving = new Set(all.flatMap((d) => d.elsewhere.map((r) => r.email)));
  const save = useMutation({
    // One at a time: Cloudflare limits how fast rules may change, and a failure should stop the rest.
    mutationFn: async () => {
      for (const email of wanted) {
        const zone = all.find((d) => d.name === domainOf(email))!;
        await api("POST", "/addresses", { zoneId: zone.id, local: email.slice(0, email.lastIndexOf("@")), mode: "inbox", takeOver: moving.has(email) });
        setWanted((w) => w.filter((e) => e !== email));
      }
    },
    onSuccess: next,
    onSettled: refreshAddresses,
  });
  const add = () => {
    const local = typed.trim().toLowerCase();
    if (!local) return;
    if (local === "*" || !isLocalPart(local)) return setWrong("Use letters, numbers, dots, dashes and underscores");
    const email = `${local}@${domain!.name}`;
    if (here.some((a) => a.email === email)) return setWrong(`${email} is already here`);
    setWanted((w) => (w.includes(email) ? w : [...w, email]));
    setTyped("");
    setWrong("");
  };
  const own = here.filter((a) => domain && domainOf(a.email) === domain.name);
  const made = wanted.filter((e) => domain && domainOf(e) === domain.name && !moving.has(e) && !e.startsWith("*@"));
  const rest = `*@${domain?.name}`;
  // The colours the server is about to hand out.
  const used = here.map((a) => a.colour);
  const fresh = wanted.map((email) => { const colour = leastUsed(used, 8); used.push(colour); return { email, colour }; });
  const row = (email: string, note: string, on: boolean, fixed = false) => (
    <label key={email} className="pick"><input type="checkbox" checked={on} disabled={fixed || save.isPending} onChange={() => toggle(email)} /><strong>{localOf(email)}<span>@{domainOf(email)}</span></strong><small>{note}</small></label>
  );
  return (
    <Frame
      title="Choose your addresses" lede="Tick the ones to read here. The rest keep going where they go now."
      at={3} back="/setup/cloudflare" close={close} busy={save.isPending} submit={() => (typed.trim() ? add() : wanted.length ? save.mutate() : next())}
      go={save.isPending ? `${wanted.length} to go` : typed.trim() ? "Add" : !wanted.length ? "Continue" : wanted.every((e) => moving.has(e)) ? `Move ${wanted.length} here` : `Add ${wanted.length} here`}
      preview={<Preview shown={here} fresh={fresh} text={wanted.length ? "New mail to the ones you ticked will land here. You can undo it any time." : here.length ? "New mail lands here." : "Addresses you choose appear on the left."} />}
    >
      {!cloudflare && <div className="notice"><p>Connect Cloudflare first, so Inboxflare can find your domains.</p><Link href="/setup/cloudflare" className="button">Connect</Link></div>}
      <Problem error={domains.error} />
      {domains.isLoading && <p className="muted">Asking Cloudflare for your domains</p>}
      {domains.data?.length === 0 && <p className="notice">Your token does not cover any active domain. Edit it at Cloudflare and add the domains you want here.</p>}
      {all.length > 1 && <div className="segments" role="group" aria-label="Domain">{all.map((d) => <button key={d.name} type="button" aria-pressed={d === domain} onClick={() => { setPicked(d.name); setWrong(""); }}>{d.name}</button>)}</div>}
      {domain && <DomainNotices key={domain.id} domain={domain} />}
      {domain?.receiving && (
        <>
          {own.length > 0 && <fieldset><legend>Already here</legend><div className="picks">{own.map((a) => row(a.email, "", true, true))}</div></fieldset>}
          {domain.elsewhere.length > 0 && <fieldset><legend>Going {domain.elsewhere.every((r) => r.to.endsWith("@gmail.com")) ? "to Gmail" : "somewhere else"} today</legend><div className="picks">{domain.elsewhere.map((r) => row(r.email, r.to, wanted.includes(r.email)))}</div></fieldset>}
          <fieldset>
            <legend>Make a new one</legend>
            {made.length > 0 && <div className="picks">{made.map((e) => row(e, "New", true))}</div>}
            <div className="joined">
              <input aria-label={`New address at ${domain.name}`} placeholder="billing" value={typed} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => { setTyped(e.target.value); setWrong(""); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
              <span>@{domain.name}</span><button type="button" className="button" onClick={add}>Add</button>
            </div>
            {wrong && <p className="problem" role="alert">{wrong}</p>}
            {!moving.has(rest) && !own.some((a) => a.email === rest) && <label className="check"><input type="checkbox" checked={wanted.includes(rest)} disabled={save.isPending} onChange={() => toggle(rest)} />Also catch mail to any other name at this domain</label>}
          </fieldset>
        </>
      )}
      <Problem error={save.error} />
    </Frame>
  );
}

function Appearance() {
  const theme = useTheme();
  return (
    <fieldset>
      <legend>Appearance <small>On this device</small></legend>
      <div className="looks">
        {([["system", "Automatic"], ["light", "Light"], ["dark", "Dark"]] as const).map(([t, name]) => (
          <label key={t}><input type="radio" name="theme" checked={theme === t} onChange={() => setTheme(t)} /><span data-look={t}><i /><i /></span>{name}</label>
        ))}
      </div>
    </fieldset>
  );
}

function LookStep({ next, close }: StepProps) {
  const { brand } = useSite().data!;
  const here = useAddresses().data;
  const [name, setName] = useState(brand.name);
  const save = useSaveBrand();
  return (
    <Frame title="Make it yours" lede="Everyone you invite sees this name, icon and colour, and so does your Home Screen." at={4} back="/setup/addresses" close={close} go="Continue" busy={save.isPending}
      submit={() => (name.trim() === brand.name ? next() : save.mutateAsync({ name }).then(next, () => {}))}
      preview={<Preview name={name} shown={here} text="New mail lands here." />}>
      <div className="stack">
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></label>
        <fieldset><legend>Icon</legend><IconChoice save={save} /></fieldset>
        <fieldset><legend>Colour</legend><Swatches save={save} /></fieldset>
        <Appearance />
        <Problem error={save.error} />
      </div>
    </Frame>
  );
}

function PeopleStep({ next, close }: StepProps) {
  const here = useAddresses().data ?? [];
  const others = (useTeam().data ?? []).filter((m) => !m.owner);
  const [person, setPerson] = useState({ name: "", username: "", addresses: [] as string[] });
  const [sent, setSent] = useState<{ name: string; link: string } | null>(null);
  const add = useMutation({
    mutationFn: () => api<{ link: string }>("POST", "/team", person),
    onSuccess: ({ link }) => { setSent({ name: person.name, link }); return refresh("team", "addresses"); },
  });
  const first = person.name.trim().split(" ")[0];
  const typing = !sent && !!(first || person.username);
  return (
    <Frame title="Share with someone?" lede="They sign in on their own and see only the addresses you give them." at={5} back="/setup/look" close={close} busy={add.isPending}
      go={typing ? "Make their link" : "Continue"} submit={() => (typing ? add.mutate() : next())} skip={typing ? { label: "Not now", go: next } : undefined}
      preview={first ? <Preview caption={`What ${first} sees`} title={`${first}’s inbox`} shown={here.filter((a) => person.addresses.includes(a.id))} text={person.addresses.length ? "Only mail to the addresses you ticked." : "Nothing until you tick an address."} /> : <Preview caption="Your inbox" shown={here} text="New mail lands here." />}>
      <div className="stack">
        {others.length > 0 && !sent && <Done title={others.length === 1 ? "1 person is here" : `${others.length} people are here`} text={names.format(others.map((m) => m.name))} />}
        {sent ? (
          <>
            <ShareLink key={sent.link} {...sent} />
            <div><button type="button" className="button" onClick={() => { setSent(null); setPerson({ name: "", username: "", addresses: [] }); }}>Add another person</button></div>
          </>
        ) : (
          <>
            <div className="pair">
              <label>Their name<input value={person.name} onChange={(e) => setPerson({ ...person, name: e.target.value })} maxLength={100} autoComplete="off" required={typing} /></label>
              <label>Username<input value={person.username} onChange={(e) => setPerson({ ...person, username: e.target.value })} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" required={typing} /></label>
            </div>
            {here.length > 0 && (
              <fieldset><legend>Addresses they read and answer</legend>
                <div className="picks">{here.map((a) => (
                  <label key={a.id} className="pick"><input type="checkbox" checked={person.addresses.includes(a.id)} onChange={(e) => setPerson({ ...person, addresses: e.target.checked ? [...person.addresses, a.id] : person.addresses.filter((id) => id !== a.id) })} /><strong>{localOf(a.email)}<span>@{domainOf(a.email)}</span></strong></label>
                ))}</div>
              </fieldset>
            )}
            <Problem error={add.error} />
          </>
        )}
      </div>
    </Frame>
  );
}

function AiStep({ next, close }: StepProps) {
  const { ai } = useMe().data!;
  const turnOn = useMutation({ mutationFn: (form: FormData) => api("PUT", "/settings/ai", { key: form.get("key") }).then(() => refresh("me")), onSuccess: next });
  return (
    <Frame title="Want help with long emails?" lede="Claude can sum up a conversation or draft a reply. You use your own Anthropic key and pay Anthropic for what you use." at={6} back="/setup/people" close={close}
      go={ai ? "Continue" : turnOn.isPending ? "Checking" : "Turn on"} busy={turnOn.isPending} submit={(form) => (ai ? next() : turnOn.mutate(form))} skip={ai ? undefined : { label: "Not now", go: next }}
      preview={
        <>
          <p className="caption">Example</p>
          <div className="mini" inert>
            <div className="mini-letter">
              <h2>Second sign for the new shop</h2>
              <div className="summary"><strong>Summary</strong><p>Dana opens in March and wants the same lettering, a little wider. She asks if you can come and measure this week.</p></div>
              <p>Hello Maya,</p><p>We open in March and would like the same lettering as the first shop, a little wider this time because the front is longer.</p><p>Can you come and measure one morning this week? The builders are in from eight, and the scaffold stays up until Friday.</p><p>Dana</p>
            </div>
          </div>
        </>
      }>
      <div className="stack">
        {ai ? <Done title="On" text="Turn it off in Settings" /> : (
          <>
            <label>Anthropic API key<input name="key" type="password" autoComplete="off" required /><small>Kept encrypted and never shown again</small></label>
            <Problem error={turnOn.error} />
            <div><a className="link with-icon" href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">Create a key at Anthropic <ExternalLink {...small} /></a></div>
          </>
        )}
        <fieldset><legend>What gets sent</legend><p>Only the conversation you ask about, and only when you ask. Attached files are not sent. Anthropic keeps the text for up to 30 days.</p></fieldset>
      </div>
    </Frame>
  );
}

function Ready() {
  const me = useMe().data!;
  const { brand } = useSite().data!;
  const here = useAddresses().data ?? [];
  const others = (useTeam().data ?? []).filter((m) => !m.owner);
  const [, go] = useLocation();
  const finish = useMutation({
    mutationFn: async () => { if (me.onboarding) await api("DELETE", "/settings/onboarding"); },
    // The inbox is behind the note that setup is unfinished, so that note has to be gone first.
    onSuccess: async () => { await refresh("me"); go("/"); },
  });
  const rows: [string, string, string, boolean][] = [
    ["cloudflare", "Cloudflare", me.cloudflare ? "Connected" : "Not connected", me.cloudflare],
    ["addresses", "Addresses", here.length ? list(here.map((a) => a.email)) : "None yet", here.length > 0],
    ["look", "Name and look", `${brand.name}, ${brand.colour}`, true],
    ["people", "People", others.length ? names.format(others.map((m) => (m.waiting ? `${m.name} (not signed in yet)` : m.name))) : "Only you", others.length > 0],
    ["ai", "AI help", me.ai ? "On" : "Off", me.ai],
  ];
  return (
    <Frame title={here.length ? "Your mail is ready" : "One thing is missing"} lede={here.length ? "New mail to your addresses arrives here. Older mail stays where it was." : "No mail arrives here until you choose an address. You can do that now or later."}
      back="/setup/ai" go="Open my inbox" busy={finish.isPending} submit={() => finish.mutate()} close={!me.onboarding}
      preview={<Preview caption="Your inbox" shown={here} title={here.length && me.onboarding ? "No mail yet" : "Your inbox"} text={!here.length ? "Addresses you choose appear on the left." : me.onboarding ? "Send yourself an email to try it." : "New mail lands here."} />}>
      <ul className="overview">
        {rows.map(([step, title, text, on]) => <li key={step}>{on ? <Check {...icon} /> : <span />}<div><strong>{title}</strong><p className="muted">{text}</p></div><Link href={`/setup/${step}`} className="link" aria-label={`${on ? "Change" : "Set up"} ${title}`}>{on ? "Change" : "Set up"}</Link></li>)}
      </ul>
      <p className="muted">You can run this again from Settings.</p>
      <Problem error={finish.error} />
    </Frame>
  );
}

type Invited = { name: string; username: string; first: boolean; owner: string; addresses: string[] };
/** Where an invitation or a password link leads. The token is in the part of the address that browsers keep to themselves. */
export function Join({ token, leave }: { token: string; leave: () => void }) {
  const [joined, setJoined] = useState(false);
  const who = useQuery({ queryKey: ["join", token], queryFn: () => api<Invited>("POST", "/join", { token }), staleTime: Infinity });
  const shown = (who.data?.addresses ?? []).map((email, colour) => ({ email, colour }));
  const join = useMutation({
    mutationFn: (form: FormData) => api("POST", "/join", { token, password: form.get("password") }),
    onSuccess: async () => {
      // The link is used up now, so it must not be asked about again. The name and colours stay, so the screen does too.
      await client.resetQueries({ predicate: (q) => q.queryKey[0] !== "join" && q.queryKey[0] !== "state" });
      if (who.data!.first) setJoined(true);
      else leave();
    },
  });
  const save = useMutation({ mutationFn: (form: FormData) => saveName(form.get("name"), who.data!.name), onSuccess: leave });
  if (who.error) return <main className="door"><Problem error={who.error} /><button type="button" className="button" onClick={leave}>Go to sign in</button></main>;
  if (!who.data) return <main className="setup" />;
  const { name, username, first, owner, addresses } = who.data;
  const preview = <Preview caption="Your inbox" shown={shown} text={addresses.length ? `Mail to ${list(addresses)}.` : `Nothing yet. ${owner} has not shared an address with you.`} />;
  if (joined)
    return (
      <Frame key="look" title="How should it look?" lede="You can change both of these in Settings." at={2} of={2} go="Open my inbox" busy={save.isPending} submit={save.mutate} preview={preview}>
        <div className="stack"><YourName name={name} /><Appearance /><Problem error={save.error} /></div>
      </Frame>
    );
  return (
    <Frame title={first ? `Welcome, ${name.split(" ")[0]}` : "Choose a new password"} at={first ? 1 : undefined} of={2} go={first ? "Continue" : "Open my inbox"} busy={join.isPending} submit={join.mutate} preview={preview}
      lede={!first ? "Your old one stops working, and your other devices are signed out." : addresses.length ? `${owner} shared ${list(addresses)} with you. Read and answer that mail here.` : `${owner} made an account for you here.`}>
      <div className="stack">
        <label>Your username<input name="username" autoComplete="username" value={username} readOnly /><small>You sign in with this</small></label>
        <NewPassword label="Choose a password" />
        <Problem error={join.error} />
      </div>
    </Frame>
  );
}
