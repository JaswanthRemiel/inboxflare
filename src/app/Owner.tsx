// Settings only the owner sees: people, look, and the keys the app works with.
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { COLOURS, SERVICES, type Service } from "../worker/lib.ts";
import { api, client, type Member, refreshAddresses, useAddresses, useSite, useTeam } from "./api.ts";
import { Mark, Problem, useToast } from "./ui.tsx";

export const refresh = (...keys: string[]) => Promise.all(keys.map((k) => client.invalidateQueries({ queryKey: [k] })));

export function People() {
  const team = useTeam();
  const addresses = useAddresses().data ?? [];
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState<{ name: string; link: string } | null>(null);
  const done = () => refresh("team", "addresses");
  const add = useMutation({
    mutationFn: (body: { name: string }) => api<{ link: string }>("POST", "/team", body).then((r) => ({ ...r, name: body.name })),
    onSuccess: (r) => { setLink(r); setAdding(false); done(); },
  });
  const renew = useMutation({ mutationFn: (m: Member) => api<{ link: string }>("POST", `/team/${m.id}/link`).then((r) => ({ ...r, name: m.name })), onSuccess: setLink });
  const remove = useMutation({ mutationFn: (m: Member) => api("DELETE", `/team/${m.id}`), onSuccess: () => { setLink(null); done(); } });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    add.mutate({ name: String(f.get("name")), username: f.get("username"), addresses: f.getAll("addresses") } as { name: string });
  };
  return (
    <div>
      <Problem error={team.error ?? renew.error ?? remove.error} />
      <ul className="people">
        {team.data?.map((m) => (
          <li key={m.id}>
            <div><strong>{m.name}</strong> <span className="muted">{m.username}{!!m.owner && ", owner"}{!!m.waiting && ", has not signed in yet"}</span>
              <p>{m.addresses.length ? m.addresses.map((a) => (a.startsWith("*@") ? `everything else ${a.slice(1)}` : a)).join(", ") : "No addresses yet"}</p></div>
            {!m.owner && (
              <>
                <button type="button" className="button" disabled={renew.isPending} onClick={() => renew.mutate(m)}>{m.waiting ? "New link" : "Reset password"}</button>
                <button type="button" className="button danger" disabled={remove.isPending} onClick={() => confirm(`Remove ${m.name}? They are signed out and their drafts are deleted. Mail stays, and addresses only they read go to you.`) && remove.mutate(m)}>Remove</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {link && <ShareLink key={link.link} {...link} />}
      {adding ? (
        <form className="stack" onSubmit={submit}>
          <label>Name<input name="name" maxLength={100} autoFocus required /><small>People see this on mail they send</small></label>
          <label>Username<input name="username" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" required /></label>
          {addresses.length > 0 && (
            <fieldset>
              <legend>Addresses they read and answer</legend>
              {addresses.map((a) => <label key={a.id} className="check"><input type="checkbox" name="addresses" value={a.id} />{a.email.startsWith("*@") ? `Everything else ${a.email.slice(1)}` : a.email}</label>)}
            </fieldset>
          )}
          <Problem error={add.error} />
          <div className="actions"><button className="button primary" disabled={add.isPending}>Add person</button><button type="button" className="button" onClick={() => setAdding(false)}>Cancel</button></div>
        </form>
      ) : (
        <button type="button" className="button" onClick={() => { setAdding(true); setLink(null); }}>Add a person</button>
      )}
    </div>
  );
}

export function ShareLink({ name, link }: { name: string; link: string }) {
  const toast = useToast();
  const box = useRef<HTMLInputElement>(null);
  const copy = () => navigator.clipboard.writeText(link).then(() => toast({ text: "Link copied" }), () => box.current?.select());
  return (
    <div className="share" role="status">
      <strong>Send this link to {name}</strong>
      <input ref={box} aria-label="Sign-in link" value={link} readOnly onFocus={(e) => e.target.select()} />
      <small>They choose a password with it. It works once, for 7 days, and is not shown again.</small>
      <div><button type="button" className="button primary" onClick={copy}>Copy link</button></div>
    </div>
  );
}

/** Any picture becomes a 512-pixel PNG on white, because phones paint transparent icons black. */
async function squareIcon(file: File) {
  const picture = await createImageBitmap(file).catch(() => { throw new Error("That picture could not be opened. Try a PNG or JPEG"); });
  const canvas = Object.assign(document.createElement("canvas"), { width: 512, height: 512 });
  const paint = canvas.getContext("2d")!;
  paint.fillStyle = "#fff";
  paint.fillRect(0, 0, 512, 512);
  const scale = 512 / Math.max(picture.width, picture.height);
  const [w, h] = [picture.width * scale, picture.height * scale];
  paint.drawImage(picture, (512 - w) / 2, (512 - h) / 2, w, h);
  return new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("That picture could not be used"))), "image/png"));
}

export function useSaveBrand(saved?: () => void) {
  const { brand } = useSite().data!;
  return useMutation({
    mutationFn: async (change: { name?: string; colour?: string; icon?: File | "none" }) => {
      const form = new FormData();
      form.set("name", change.name ?? brand.name);
      form.set("colour", change.colour ?? brand.colour);
      if (change.icon) form.set("icon", change.icon === "none" ? "none" : new File([await squareIcon(change.icon)], "icon.png"));
      await api("PUT", "/settings/brand", form);
    },
    onSuccess: () => { saved?.(); return refresh("state"); },
  });
}

export function Look() {
  const { brand } = useSite().data!;
  const toast = useToast();
  const save = useSaveBrand(() => toast({ text: "Saved" }));
  return (
    <div className="stack">
      <form className="inline" onSubmit={(e) => { e.preventDefault(); save.mutate({ name: String(new FormData(e.currentTarget).get("name")) }); }}>
        <input name="name" aria-label="Name" defaultValue={brand.name} maxLength={40} required /><button className="button" disabled={save.isPending}>Save</button>
      </form>
      <IconChoice save={save} />
      <Swatches save={save} />
      <Problem error={save.error} />
      <small>A phone that already has the app keeps its old icon until you add it to the Home Screen again.</small>
    </div>
  );
}

type SaveBrand = { save: ReturnType<typeof useSaveBrand> };
export function IconChoice({ save }: SaveBrand) {
  const { brand } = useSite().data!;
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="icon-choice">
      <Mark />
      <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => { const [file] = e.target.files ?? []; if (file) save.mutate({ icon: file }); e.target.value = ""; }} />
      <button type="button" className="button" disabled={save.isPending} onClick={() => picker.current?.click()}>Choose an icon</button>
      {!!brand.icon && <button type="button" className="button" disabled={save.isPending} onClick={() => save.mutate({ icon: "none" })}>Use the Inboxflare icon</button>}
    </div>
  );
}
export function Swatches({ save }: SaveBrand) {
  const { brand } = useSite().data!;
  return (
    <div className="swatches" role="radiogroup" aria-label="Colour">
      {COLOURS.map((c) => <input key={c} type="radio" name="colour" data-accent={c} aria-label={c} title={c} checked={brand.colour === c} disabled={save.isPending} onChange={() => save.mutate({ colour: c })} />)}
    </div>
  );
}

function KeyForm({ label, button, send, children }: { label: string; button: string; send: (value: string) => Promise<void>; children?: ReactNode }) {
  const toast = useToast();
  const save = useMutation({ mutationFn: send });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    save.mutateAsync(String(new FormData(form).get("key"))).then(() => { form.reset(); toast({ text: "Connected" }); return Promise.all([refresh("me"), refreshAddresses()]); }, () => {});
  };
  return (
    <form className="stack" onSubmit={submit}>
      {children}
      <label>{label}<input name="key" type="password" autoComplete="off" required /><small>Stored encrypted. It is never shown again</small></label>
      <Problem error={save.error} />
      <div><button className="button primary" disabled={save.isPending}>{save.isPending ? "Checking" : button}</button></div>
    </form>
  );
}

export const NEEDS = [["Zone", "Zone", "Read"], ["Zone", "Zone Settings", "Edit"], ["Zone", "DNS", "Edit"], ["Zone", "Email Routing Rules", "Edit"], ["Account", "Email Routing Addresses", "Edit"], ["Account", "Email Sending", "Edit"]];
// Cloudflare fills in the permissions it has names for. The rest are added by hand.
export const TOKEN_PAGE = `https://dash.cloudflare.com/profile/api-tokens?name=Inboxflare&accountId=*&zoneId=all&permissionGroupKeys=${encodeURIComponent(JSON.stringify([{ key: "zone", type: "read" }, { key: "zone_settings", type: "edit" }, { key: "dns", type: "edit" }]))}`;

export const ConnectCloudflare = () => (
  <KeyForm label="API token" button="Connect" send={(token) => api("PUT", "/settings/cloudflare", { token })}>
    <ol className="steps">
      <li><a className="link" href={TOKEN_PAGE} target="_blank" rel="noreferrer">Create a token at Cloudflare</a>. The first three permissions should already be filled in</li>
      <li>Add the missing ones, so that it has all six:
        <table className="needs"><tbody>{NEEDS.map(([scope, name, access]) => <tr key={name}><td>{scope}</td><td>{name}</td><td>{access}</td></tr>)}</tbody></table>
      </li>
      <li>Under Zone Resources, choose the domains you want here. Create the token and paste it below</li>
    </ol>
  </KeyForm>
);

/** Choosing an AI service takes two rounds: the key first, then one of the models that key can use. Claude needs only the key. */
export function useAiForm(done: () => void) {
  const [service, setService] = useState<Service>("anthropic");
  const [models, setModels] = useState<string[] | null>(null);
  const asksModel = service !== "anthropic" && !models;
  const save = useMutation({
    mutationFn: async (form: FormData) => {
      const typed = Object.fromEntries(form);
      if (asksModel) return setModels((await api<{ models: string[] }>("POST", "/settings/ai/models", typed)).models);
      await api("PUT", "/settings/ai", typed);
      await refresh("me");
      done();
    },
  });
  const { keys, company, rules } = SERVICES[service];
  const again = () => (setModels(null), save.reset());
  return {
    save, go: save.isPending ? "Checking" : asksModel ? "Choose a model" : "Turn on",
    rules: `Only the conversation someone asks about goes to ${company}, and only when they ask. Attached files are not sent. ${rules}`,
    fields: (
      <>
        <label>Service<select name="service" value={service} onChange={(e) => (setService(e.target.value as Service), again())}>{Object.entries(SERVICES).map(([id, s]) => <option key={id} value={id}>{s.name}</option>)}</select></label>
        {service === "other" && <label>Address<input name="url" type="url" placeholder="https://api.example.com/v1" autoComplete="off" required onChange={again} /><small>Any service that offers an OpenAI-compatible API</small></label>}
        <label key={service}>API key<input name="key" type="password" autoComplete="off" required onChange={again} /><small>Stored encrypted. It is never shown again{keys && <>. <a className="link" href={keys} target="_blank" rel="noreferrer">Create a key</a></>}</small></label>
        {models && (
          <label>Model
            {models.length ? <select name="model" required autoFocus defaultValue=""><option value="" disabled>Choose one</option>{models.map((m) => <option key={m}>{m}</option>)}</select> : <input name="model" autoComplete="off" required autoFocus />}
            <small>{models.length ? "" : "This service has no list, so type the model's name. "}Turning it on sends one short test, which costs next to nothing</small>
          </label>
        )}
        <Problem error={save.error} />
      </>
    ),
  };
}

export function ConnectAi({ ai }: { ai: { by: string; company: string } | null }) {
  const toast = useToast();
  const off = useMutation({ mutationFn: () => api("DELETE", "/settings/ai"), onSuccess: () => refresh("me") });
  const { fields, save, go, rules } = useAiForm(() => toast({ text: "AI help is on" }));
  if (ai)
    return (
      <div>
        <p>On for everyone here, with {ai.by}{ai.by !== "Claude" && ` at ${ai.company}`}. Open an email and choose Summarise, or the pen beside the reply box.</p>
        <div className="actions"><button type="button" className="button" disabled={off.isPending} onClick={() => off.mutate()}>Turn off and forget the key</button></div>
        <Problem error={off.error} />
      </div>
    );
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), save.mutate(new FormData(e.currentTarget)))}>
      {fields}
      <p>{rules}</p>
      <div><button className="button primary" disabled={save.isPending}>{go}</button></div>
    </form>
  );
}
