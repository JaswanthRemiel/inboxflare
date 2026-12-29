import { useMutation } from "@tanstack/react-query";
import { Bold, ChevronsUpDown, Link as LinkIcon, List, Paperclip, Send, Trash2, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Link } from "wouter";
import { api, client, type Draft, refreshMail, useAddresses, useMe, usePeople } from "./api.ts";
import { fileSize, parseRecipients } from "./format.ts";
import { icon, IconButton, Problem, small, Tag, useToast } from "./ui.tsx";

const KEY = "inboxflare-draft";
export const blankDraft = (): Draft => ({ id: crypto.randomUUID(), to: [], cc: [], bcc: [], subject: "", html: "" });
/** What was open when the page closed or reloaded. */
export function savedDraft(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return d?.id && Array.isArray(d.to) ? d : null;
  } catch {
    return null;
  }
}

export function Compose({ draft, close }: { draft: Draft; close: () => void }) {
  const me = useMe().data;
  const active = useAddresses().data?.filter((a) => a.mine && a.mode !== "paused" && !a.email.startsWith("*@")).map((a) => a.email);
  const [d, setD] = useState(draft);
  const [files, setFiles] = useState<File[]>([]);
  const [more, setMore] = useState(draft.cc.length + draft.bcc.length > 0);
  const [saved, setSaved] = useState<"" | "Saving" | "Draft saved" | "Not saved, trying again">("");
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const toast = useToast();
  // A catch-all address you got mail at can answer too, though it is not in the list.
  const options = [...new Set([...(d.from ? [d.from] : []), ...(active ?? [])])];
  const from = d.from ?? options[0] ?? "";
  const set = (patch: Partial<Draft>) => setD((old) => ({ ...old, ...patch }));

  // Saving: every change goes to this browser at once and to the server after a pause.
  const store = useRef({ d, dirty: savedDraft()?.id === draft.id, // the page may have closed before its last save
     over: false, busy: Promise.resolve() as Promise<unknown> });
  const push = () => {
    const s = store.current;
    if (!s.dirty || s.over) return s.busy;
    s.dirty = false;
    setSaved("Saving");
    const { id, at: _, ...body } = s.d;
    return (s.busy = s.busy.then(() => api("PUT", `/drafts/${id}`, body)).then(
      () => { setSaved("Draft saved"); for (const part of ["drafts", "counts"]) void client.invalidateQueries({ queryKey: ["mail", part] }); },
      () => { s.dirty = true; setSaved("Not saved, trying again"); },
    ));
  };
  useEffect(() => {
    const s = store.current;
    if (s.d === d) return;
    s.d = d;
    s.dirty = true;
    localStorage.setItem(KEY, JSON.stringify(d));
  }, [d]);
  useEffect(() => {
    const t = setInterval(push, 1500);
    return () => {
      clearInterval(t);
      const s = store.current;
      // This browser keeps its copy until the server has one.
      void push().then(() => (s.over || !s.dirty) && savedDraft()?.id === draft.id && localStorage.removeItem(KEY));
    };
    // The draft's id keys this component, so it lives as long as one draft.
  }, []);

  useEffect(() => {
    editor.current!.innerHTML = draft.html;
    dialog.current!.showModal();
    if (!draft.to.length) return dialog.current!.querySelector<HTMLElement>(".recipients input")!.focus();
    editor.current!.focus();
    getSelection()?.collapse(editor.current!, 0);
  }, []);

  const send = useMutation({
    mutationFn: async () => {
      const s = store.current;
      s.over = true; // no save may land after the server deletes the sent draft
      await s.busy;
      const form = new FormData();
      form.set("message", JSON.stringify({ from, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, html: d.html || "<br>", replyTo: d.replyTo, forwardFiles: d.files?.map((f) => f.id), draftId: d.id }));
      for (const f of files) form.append("file", f);
      return api("POST", "/send", form);
    },
    onSuccess: () => { toast({ text: "Sent" }); refreshMail(); close(); },
    onError: () => { store.current.over = false; store.current.dirty = true; },
  });
  const submit = (e: FormEvent) => (e.preventDefault(), send.isPending || send.mutate());
  const leave = () => {
    if (files.length && !confirm("Drafts keep the text but not the files you attached. Close anyway?")) return;
    close();
  };
  const discard = async () => {
    if ((d.to.length || d.subject || editor.current?.textContent?.trim()) && !confirm("Delete this draft?")) return;
    const s = store.current;
    s.over = true;
    await s.busy;
    await api("DELETE", `/drafts/${d.id}`).catch((e: Error) => toast({ text: e.message }));
    refreshMail();
    close();
  };
  const format = (command: string, value?: string) => {
    editor.current?.focus();
    // Old, but the only editing command every browser has.
    document.execCommand(command, false, value);
    set({ html: editor.current!.innerHTML });
  };
  const link = () => {
    const typed = prompt("Link to")?.trim();
    if (!typed) return;
    const url = /^(https?:|mailto:)/i.test(typed) ? typed : `https://${typed}`;
    if (getSelection()?.isCollapsed) format("insertText", url);
    else format("createLink", url);
  };
  return (
    <dialog ref={dialog} className="compose" aria-label="New email" onClose={close} onCancel={(e) => { if (e.target === e.currentTarget) e.preventDefault(), leave(); }}>
      <form
        onSubmit={submit}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          if (e.metaKey || e.ctrlKey) submit(e);
          else if (e.target instanceof HTMLInputElement) e.preventDefault(); // Enter in the subject must not send half an email
        }}
      >
        <header className="bar">
          <button type="button" className="button" title="Close and keep draft" onClick={leave}>Close</button>
          {/* Keeping the mouse press from moving focus keeps the selected words selected. */}
          <span className="tools" onMouseDown={(e) => e.preventDefault()}>
            <IconButton label="Bold" onClick={() => format("bold")}><Bold {...icon} /></IconButton>
            <IconButton label="List" onClick={() => format("insertUnorderedList")}><List {...icon} /></IconButton>
            <IconButton label="Link" onClick={link}><LinkIcon {...icon} /></IconButton>
            <IconButton label="Attach files" onClick={() => picker.current?.click()}><Paperclip {...icon} /></IconButton>
          </span>
          <button className="button primary" disabled={send.isPending || !from}><Send {...small} />{send.isPending ? "Sending" : "Send"}</button>
        </header>
        <input ref={picker} type="file" multiple hidden onChange={(e) => { setFiles([...files, ...(e.target.files ?? [])]); e.target.value = ""; }} />
        {active && !options.length && <p className="notice">You need an address to send from. {me?.owner ? <Link href="/addresses" onClick={close}>Add one</Link> : "Ask the owner to give you one."}</p>}
        <Recipients label="To" value={d.to} change={(to) => set({ to })} >
          {!more && <button type="button" className="link" onClick={() => setMore(true)}>Cc, Bcc</button>}
        </Recipients>
        {more && <Recipients label="Cc" value={d.cc} change={(cc) => set({ cc })} />}
        {more && <Recipients label="Bcc" value={d.bcc} change={(bcc) => set({ bcc })} />}
        <label className="field"><span>From</span>{from && <Tag email={from} />}<select value={from} onChange={(e) => set({ from: e.target.value })}>{options.map((o) => <option key={o}>{o}</option>)}</select><ChevronsUpDown {...small} /></label>
        <label className="field"><span>Subject</span><input className="subject-input" value={d.subject} maxLength={900} onChange={(e) => set({ subject: e.target.value })} /></label>
        <div
          ref={editor} className="editor" contentEditable role="textbox" aria-multiline="true" aria-label="Message" suppressContentEditableWarning
          onInput={(e) => set({ html: e.currentTarget.innerHTML })}
          onPaste={(e) => {
            // Pasted styling from other pages makes ugly mail, so only the words come along.
            e.preventDefault();
            const pasted = [...e.clipboardData.files];
            if (pasted.length) setFiles((old) => [...old, ...pasted]);
            else document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
          }}
        />
        {files.length + (d.files?.length ?? 0) > 0 && (
          <ul className="attached">
            {d.files?.map((f) => <Attached key={f.id} name={f.name} size={f.size} remove={() => set({ files: d.files!.filter((x) => x !== f) })} />)}
            {files.map((f, i) => <Attached key={i} name={f.name} size={f.size} remove={() => setFiles(files.filter((x) => x !== f))} />)}
          </ul>
        )}
        <Problem error={send.error} />
        <footer>
          <span role="status">{saved}</span>
          <IconButton label="Delete draft" onClick={discard}><Trash2 {...icon} /></IconButton>
        </footer>
      </form>
    </dialog>
  );
}

const Attached = ({ name, size, remove }: { name: string; size: number; remove: () => void }) => (
  <li><span>{name}</span><small>{fileSize(size)}</small><button type="button" aria-label={`Remove ${name}`} onClick={remove}><X {...small} size={16} /></button></li>
);

function Recipients({ label, value, change, children }: { label: string; value: string[]; change: (v: string[]) => void; children?: React.ReactNode }) {
  const people = usePeople().data ?? [];
  const [typed, setTyped] = useState("");
  const id = useId();
  const add = (text: string) => {
    const found = parseRecipients(text);
    if (found.length) change([...new Set([...value, ...found])]);
    setTyped("");
  };
  const nameOf = (email: string) => people.find((p) => p.email === email.toLowerCase())?.name || email;
  return (
    <div className="field recipients">
      <label htmlFor={id}>{label}</label>
      {value.map((email) => <span key={email} className="chip" title={email}>{nameOf(email)}<button type="button" aria-label={`Remove ${nameOf(email)}`} onClick={() => change(value.filter((v) => v !== email))}><X {...small} size={14} /></button></span>)}
      <input
        id={id} type="text" inputMode="email" autoCapitalize="off" autoComplete="off" spellCheck={false} list={`${id}-people`} value={typed}
        onChange={(e) => {
          const v = e.target.value;
          // A picked suggestion arrives as one whole address in a single change.
          if (/[,;\s]$/.test(v) || (v.length > typed.length + 1 && people.some((p) => p.email === v))) add(v);
          else setTyped(v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && typed && !e.metaKey && !e.ctrlKey) e.preventDefault(), add(typed);
          if (e.key === "Backspace" && !typed && value.length) change(value.slice(0, -1));
        }}
        onPaste={(e) => (e.preventDefault(), add(e.clipboardData.getData("text")))}
        onBlur={() => typed && add(typed)}
      />
      <datalist id={`${id}-people`}>{people.filter((p) => !value.includes(p.email)).map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}</datalist>
      {children}
    </div>
  );
}
