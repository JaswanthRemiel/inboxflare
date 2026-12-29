import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronsUpDown, Forward, Inbox, Pause, Plus, Split } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSearchParams } from "wouter";
import { type Address, api, type Domain, type Mode, refreshAddresses, useAddresses, useDomains, useMe, useTeam } from "./api.ts";
import { ConnectCloudflare } from "./Owner.tsx";
import { shortDate } from "./format.ts";
import { domainOf, localOf, MenuButton, Problem, small, Tag, useToast } from "./ui.tsx";

const MODES: { mode: Mode; name: string; hint: string }[] = [
  { mode: "inbox", name: "Keep in this inbox", hint: "Mail arrives here and nowhere else" },
  { mode: "both", name: "Keep and send a copy", hint: "Mail arrives here, and a copy goes to another address" },
  { mode: "forward", name: "Forward only", hint: "Sent on, with no copy here" },
  { mode: "paused", name: "Paused", hint: "Senders are told the address is not accepting mail" },
];
const GOES = { inbox: ["Keep in this inbox", Inbox], both: ["Keep and send a copy", Split], forward: ["Forward only", Forward], paused: ["Paused", Pause] } as const;

export function Addresses() {
  const addresses = useAddresses();
  const connected = useMe().data!.cloudflare;
  const domains = useDomains(connected);
  const [params] = useSearchParams();
  const [picked, setPicked] = useState("");
  // Without Cloudflare's answer the stored addresses are still worth showing.
  const known = [...new Set((addresses.data ?? []).map((a) => domainOf(a.email)))].map((name): Domain => ({ id: name, name, receiving: true, sending: null, elsewhere: [], broken: [] }));
  const list = domains.data ?? known;
  const domain = list.find((d) => d.name === picked) ?? list[0];
  return (
    <main className="pane">
      <div className="page">
        {!connected && (
          <>
            <div className="page-title"><MenuButton /><h1>Connect Cloudflare</h1></div>
            <p className="muted">Inboxflare needs a token to find your domains and route their mail here.</p>
            <div className="connect"><ConnectCloudflare /></div>
          </>
        )}
        <Problem error={addresses.error ?? domains.error} />
        {domains.data?.length === 0 && <p className="notice">Your API token does not cover any active domain. Edit it at Cloudflare and add the domains you want here.</p>}
        {!connected && !domain ? null : domain ? (
          <DomainPage key={`${domain.name} ${params.has("add")}`} domain={domain} offline={!domains.data} startAdding={params.has("add")} addresses={(addresses.data ?? []).filter((a) => domainOf(a.email) === domain.name)}>
            {list.length > 1 && (
              <div className="segments" role="group" aria-label="Domain">
                {list.map((d) => <button key={d.name} type="button" aria-pressed={d === domain} onClick={() => setPicked(d.name)}>{d.name}</button>)}
              </div>
            )}
          </DomainPage>
        ) : (
          <><div className="page-title"><MenuButton /><h1>Addresses</h1></div>{domains.isLoading && <p className="muted">Asking Cloudflare for your domains</p>}</>
        )}
      </div>
    </main>
  );
}

/** What a domain still needs before mail can come in and go out. */
export function DomainNotices({ domain }: { domain: Domain }) {
  const turnOn = useMutation({ mutationFn: (part: "receiving" | "sending") => api("POST", `/addresses/domains/${domain.id}/${part}`), onSuccess: refreshAddresses });
  return (
    <>
      {domain.error && <p className="problem">{domain.error}</p>}
      {!domain.receiving && !domain.error && (
        <div className="notice">
          <p>{domain.name} does not receive mail through Cloudflare yet. Turning it on adds the DNS records it needs.</p>
          <button type="button" className="button" disabled={turnOn.isPending} onClick={() => turnOn.mutate("receiving")}>Turn on receiving</button>
        </div>
      )}
      {domain.receiving && domain.sending === false && (
        <div className="notice">
          <p>You can receive here but not send. Turning it on adds the DNS records that prove mail is yours. Cloudflare needs Workers Paid to deliver to people you have not verified.</p>
          <button type="button" className="button" disabled={turnOn.isPending} onClick={() => turnOn.mutate("sending")}>Turn on sending</button>
        </div>
      )}
      <Problem error={turnOn.error} />
    </>
  );
}

function DomainPage({ domain, addresses, offline, startAdding, children }: { domain: Domain; addresses: Address[]; offline: boolean; startAdding: boolean; children: React.ReactNode }) {
  const [adding, setAdding] = useState(startAdding);
  const toast = useToast();
  const move = useMutation({
    // One at a time: Cloudflare limits how fast rules may change, and a failure should stop the rest.
    mutationFn: async (emails: string[]) => {
      for (const email of emails) await api("POST", "/addresses", { zoneId: domain.id, local: email.slice(0, email.lastIndexOf("@")), mode: "inbox", takeOver: true });
      return emails.length;
    },
    onSuccess: (n) => toast({ text: n === 1 ? "Moved. New mail arrives here" : `Moved ${n} addresses. New mail arrives here` }),
    onSettled: refreshAddresses,
  });
  const rest = domain.elsewhere;
  const toGmail = rest.length > 0 && rest.every((r) => r.to.endsWith("@gmail.com"));
  return (
    <>
      <div className="page-title">
        <MenuButton /><h1>Addresses</h1>
        {domain.receiving && !offline && <button type="button" className="button primary" aria-expanded={adding} onClick={() => setAdding(!adding)}><Plus {...small} />Add address</button>}
      </div>
      {children}
      <DomainNotices domain={domain} />
      {adding && !offline && domain.receiving && <AddressForm domain={domain} done={() => setAdding(false)} />}
      <ul className="addresses">{addresses.map((a) => <AddressRow key={a.id} address={a} broken={domain.broken.includes(a.email)} />)}</ul>
      {!addresses.length && !rest.length && domain.receiving && !adding && !offline && <p className="muted">No addresses at {domain.name} yet</p>}
      {rest.length > 0 && (
        <section className="elsewhere">
          <div className="page-title">
            <div>
              <h2>Still going {toGmail ? "to Gmail" : "somewhere else"}</h2>
              <p className="muted">Move {rest.length === 1 ? "it" : "these"} to read and answer that mail here. You can put {rest.length === 1 ? "it" : "them"} back any time.</p>
            </div>
            {rest.length > 1 && <button type="button" className="button" disabled={move.isPending} onClick={() => confirm(`Move all ${rest.length} here? New mail stops going to its current destination.`) && move.mutate(rest.map((r) => r.email))}>Move {rest.length === 2 ? "both" : `all ${rest.length}`} here</button>}
          </div>
          <ul>
            {rest.map((r) => (
              <li key={r.email}>
                <strong>{localOf(r.email)}<span>@{domainOf(r.email)}</span></strong>
                <span className="muted">{r.to}</span>
                <button type="button" className="button" disabled={move.isPending} onClick={() => move.mutate([r.email])}>Move here</button>
              </li>
            ))}
          </ul>
          <Problem error={move.error} />
        </section>
      )}
    </>
  );
}

function AddressRow({ address: a, broken }: { address: Address; broken: boolean }) {
  const [open, setOpen] = useState(false);
  const repair = useMutation({ mutationFn: () => api("POST", `/addresses/${a.id}/repair`), onSuccess: refreshAddresses });
  const team = useTeam().data ?? [];
  const readers = team.length > 1 && team.filter((m) => a.people.includes(m.id)).map((m) => m.name).join(", ");
  const [goes, Icon] = GOES[a.mode];
  const about = a.mode === "paused" ? "Senders are told it is not taking mail"
    : a.email.startsWith("*@") ? "Mail to any address you have not added"
    : a.lastAt ? `Last email ${shortDate(a.lastAt).replace("Yesterday", "yesterday")}` : "No mail yet";
  return (
    <li>
      <div className="address">
        <Tag email={a.email} />
        <div className="address-name"><strong>{localOf(a.email)}<span>@{domainOf(a.email)}</span></strong><p>{about}</p>{readers && <p>Read by {readers}</p>}</div>
        <p className="recent"><strong>{a.recent}</strong>in 30 days</p>
        <button type="button" className="goes" aria-expanded={open} aria-label={`${a.email}: ${goes}. Change`} onClick={() => setOpen(!open)}>
          <Icon {...small} /><span><strong>{goes}</strong>{a.forwardTo && a.mode !== "inbox" && a.mode !== "paused" && <small>{a.forwardTo}</small>}</span><ChevronsUpDown {...small} />
        </button>
      </div>
      {broken && (
        <div className="notice warning">
          <p>Its rule at Cloudflare was changed or removed, so mail is not reaching Inboxflare.</p>
          <button type="button" className="button" disabled={repair.isPending} onClick={() => repair.mutate()}>Reconnect</button>
          <Problem error={repair.error} />
        </div>
      )}
      {open && <AddressForm address={a} done={() => setOpen(false)} />}
    </li>
  );
}

function AddressForm({ address, domain, done }: { address?: Address; domain?: Domain; done: () => void }) {
  const [mode, setMode] = useState<Mode>(address?.mode ?? "inbox");
  const [rest, setRest] = useState(false);
  const team = useTeam().data ?? [];
  const toast = useToast();
  const forwards = mode === "both" || mode === "forward";
  const destinations = useQuery({ queryKey: ["destinations"], queryFn: () => api<{ email: string; verified: boolean }[]>("GET", "/addresses/destinations"), enabled: forwards });
  const shared = team.length > 1 && (mode === "inbox" || mode === "both");
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => (address ? api("PATCH", `/addresses/${address.id}`, body) : api("POST", "/addresses", { ...body, zoneId: domain!.id })),
    onSuccess: () => { toast({ text: address ? "Saved" : "Address added" }); done(); },
    onSettled: refreshAddresses,
  });
  const remove = useMutation({ mutationFn: () => api("DELETE", `/addresses/${address!.id}`), onSuccess: () => { toast({ text: "Address removed" }); refreshAddresses(); } });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate({ local: rest ? "*" : f.get("local"), mode, forwardTo: f.get("forwardTo"), people: shared ? f.getAll("people") : undefined });
  };
  const id = address?.id ?? domain!.id;
  return (
    <form className="address-form" onSubmit={submit}>
      {!address && (
        <>
          <label>Address
            <span className="joined"><input name="local" autoFocus autoCapitalize="off" autoCorrect="off" spellCheck={false} disabled={rest} required placeholder={rest ? "anything else" : "hello"} /><span>@{domain!.name}</span></span>
          </label>
          <label className="check"><input type="checkbox" checked={rest} onChange={(e) => setRest(e.target.checked)} />Catch mail to every address not listed</label>
        </>
      )}
      <fieldset>
        <legend>What happens to its mail</legend>
        {MODES.map((m) => (
          <label key={m.mode} className="choice"><input type="radio" name={`mode-${id}`} checked={mode === m.mode} onChange={() => setMode(m.mode)} /><span>{m.name}<small>{m.hint}</small></span></label>
        ))}
      </fieldset>
      {forwards && (
        <label>Forward to
          <input name="forwardTo" type="email" list={`to-${id}`} defaultValue={address?.forwardTo ?? ""} required />
          <datalist id={`to-${id}`}>{destinations.data?.filter((d) => d.verified).map((d) => <option key={d.email} value={d.email} />)}</datalist>
          <small>A new address gets a confirmation link from Cloudflare first</small>
        </label>
      )}
      {shared && (
        <fieldset>
          <legend>Who reads and answers it</legend>
          {team.map((m) => <label key={m.id} className="check"><input type="checkbox" name="people" value={m.id} defaultChecked={address ? address.people.includes(m.id) : !!m.owner} />{m.name}</label>)}
        </fieldset>
      )}
      <Problem error={save.error ?? remove.error} />
      <div className="actions">
        <button className="button primary" disabled={save.isPending}>{address ? "Save" : "Add address"}</button>
        <button type="button" className="button" onClick={done}>Cancel</button>
        {address && (
          <button type="button" className="button danger" disabled={remove.isPending} onClick={() => confirm(`Remove ${address.email}? ${address.replaced ? "Its earlier Cloudflare rule comes back." : "New mail to it will be refused."} Mail you already have stays.`) && remove.mutate()}>Remove</button>
        )}
      </div>
    </form>
  );
}
