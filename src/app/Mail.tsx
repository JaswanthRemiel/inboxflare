import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { Archive, ChevronDown, ChevronLeft, ChevronUp, FileText, Forward, Inbox, ListFilter, Mail as Envelope, MailOpen, Maximize2, OctagonAlert, Paperclip, PenLine, Reply, ReplyAll, Search, SquarePen, Star, Trash2, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "wouter";
import { api, type Attachment, type Change, type Conversation, type Draft, type Message, refreshMail, type Thread, useChange, useConversation, useCounts, useMe, usePerson, type View } from "./api.ts";
import { FOLDERS } from "./App.tsx";
import { blankDraft } from "./Compose.tsx";
import { darken } from "./darken.ts";
import { escapeHtml, fileSize, longDate, plural, shortDate } from "./format.ts";
import { useDark } from "./theme.ts";
import { Empty, icon, IconButton, isPicture, MenuButton, Problem, small, Tag, useKeys, useShell, useToast } from "./ui.tsx";

const PAGE = 50;
const EMPTY: Record<View, [string, string?]> = {
  inbox: ["You're all caught up", "New mail to your addresses lands here."],
  starred: ["No starred mail", "Star a conversation to keep it within reach."],
  sent: ["Nothing sent yet"],
  archive: ["The archive is empty", "Archived mail stays searchable, and comes back when someone replies."],
  spam: ["No spam"],
  trash: ["Trash is empty"],
};
const phone = () => matchMedia("(max-width: 820px)").matches;

/** The list and the open email, side by side. A phone shows one of them at a time. */
export function Mail({ view, id }: { view: View; id?: string }) {
  const [search, setSearch] = useSearchParams();
  const [, go] = useLocation();
  const { compose } = useShell();
  const counts = useCounts().data;
  const address = search.get("a") ?? "";
  const q = search.get("q") ?? "";
  const filter = search.get("f") ?? "";
  const page = Math.max(0, (Number(search.get("p")) || 1) - 1);
  const params = new URLSearchParams({ view, page: String(page), ...(address && { address }), ...(q && { q }), ...(filter && { filter }) }).toString();
  const list = useQuery({
    queryKey: ["mail", "list", params],
    queryFn: () => api<{ total: number; threads: Thread[] }>("GET", `/threads?${params}`),
    placeholderData: keepPreviousData,
    refetchInterval: 20_000,
  });
  const threads = list.data?.threads ?? [];
  const total = list.data?.total ?? 0;
  const [filtering, setFiltering] = useState(!!filter);
  // Selected conversations belong to one list; another list starts with none.
  const [selection, setSelection] = useState<{ of: string; ids: Set<string> } | null>(null);
  const picked = selection?.of === params ? selection.ids : null;

  const suffix = search.size ? `?${search}` : "";
  const back = `${view === "inbox" ? "/" : `/${view}`}${suffix}`;
  const href = (t: Thread) => `/${view}/${t.id}${suffix}`;
  // With room beside the list the newest email is already showing, but only opening it marks it read.
  const shown = id ?? (phone() ? undefined : threads[0]?.id);
  const at = threads.findIndex((t) => t.id === shown);
  const [newer, older] = [threads[at - 1], threads[at + 1]].map((t) => t && (() => go(href(t))));
  useKeys({ j: () => older?.(), k: () => newer?.(), ...(id && { Escape: () => go(back), u: () => go(back) }) });
  const set = (name: string, value: string) => setSearch((s) => (value ? s.set(name, value) : s.delete(name), name !== "p" && s.delete("p"), s));

  const unread = view === "inbox" && !address && !q && !filter && counts?.inbox;
  return (
    <>
      <section className="list" aria-label="Email list">
        {picked ? (
          <BulkBar view={view} threads={threads} picked={picked} setPicked={(ids) => setSelection(ids && { of: params, ids })} />
        ) : (
          <header className="bar">
            <MenuButton />
            <div className="title">
              <h1>{q ? "Search results" : address || FOLDERS.find((f) => f.view === view)!.name}</h1>
              {list.data && <p>{total >= 1000 ? "1,000+ conversations" : plural(total, "conversation")}{!!unread && `, ${unread} unread`}</p>}
            </div>
            <IconButton label="Filter and select" aria-expanded={filtering} onClick={() => { setFiltering(!filtering); if (filter) set("f", ""); }}><ListFilter {...icon} /></IconButton>
            <IconButton label="New email" className="new" onClick={() => compose()}><SquarePen {...icon} /></IconButton>
          </header>
        )}
        <SearchBox q={q} />
        {filtering && !picked && (
          <div className="filters">
            <div className="segments" role="group" aria-label="Show">
              {[["", "All"], ["unread", "Unread"], ["files", "With files"]].map(([f, name]) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => set("f", f!)}>{name}</button>)}
            </div>
            <button type="button" className="link" onClick={() => setSelection({ of: params, ids: new Set() })}>Select</button>
          </div>
        )}
        <Problem error={list.error} />
        <ul className="rows">
          {threads.map((t) => (
            <Row
              key={t.id} thread={t} href={href(t)} open={t.id === shown} selecting={!!picked} picked={!!picked?.has(t.id)}
              pick={() => setSelection({ of: params, ids: new Set(picked?.has(t.id) ? [...picked].filter((x) => x !== t.id) : [...(picked ?? []), t.id]) })}
            />
          ))}
          {total > PAGE && (
            <li className="pager">
              <button type="button" className="button" disabled={!page} onClick={() => set("p", page > 1 ? String(page) : "")}>Newer</button>
              <span>{page * PAGE + 1} to {page * PAGE + threads.length}</span>
              <button type="button" className="button" disabled={(page + 1) * PAGE >= total} onClick={() => set("p", String(page + 2))}>Older</button>
            </li>
          )}
        </ul>
        {list.isSuccess && !threads.length && (q ? <Empty title="No matches">Search looks at people, subjects and message text.</Empty> : filter ? <Empty title={filter === "unread" ? "Nothing unread" : "No mail with files"} /> : <Empty title={EMPTY[view][0]}>{EMPTY[view][1]}</Empty>)}
      </section>
      {shown ? <Reader key={shown} id={shown} glance={!id} back={back} newer={newer} older={older} /> : <main className="reader blank"><p>No email selected</p></main>}
    </>
  );
}

function SearchBox({ q }: { q: string }) {
  const [, go] = useLocation();
  const [typed, setTyped] = useState(q);
  const box = useRef<HTMLInputElement>(null);
  useKeys({ "/": () => box.current?.focus() });
  useEffect(() => setTyped(q), [q]);
  useEffect(() => {
    if (typed.trim() === q) return;
    // Searching from any folder looks through all of them.
    const t = setTimeout(() => go(typed.trim() ? `/?q=${encodeURIComponent(typed.trim())}` : "/", { replace: !!q }), 250);
    return () => clearTimeout(t);
  }, [typed, q, go]);
  return <label className="search"><Search {...small} /><input ref={box} type="search" placeholder="Search" aria-label="Search mail" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>;
}

function Row({ thread: t, href, open, selecting, picked, pick }: { thread: Thread; href: string; open: boolean; selecting: boolean; picked: boolean; pick: () => void }) {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => { if (open) row.current?.scrollIntoView({ block: "nearest" }); }, [open]);
  // shortcut: the list shows the full picture scaled down, so big ones are left out. Make thumbnails on arrival if lists feel slow.
  const picture = t.files.find((f) => isPicture(f) && f.size < 2_000_000);
  return (
    <li ref={row} className="row" data-unread={t.unread ? "" : undefined} data-open={open ? "" : undefined} data-picked={picked ? "" : undefined}>
      {selecting ? <input type="checkbox" aria-label={`Select ${t.subject}`} checked={picked} onChange={pick} /> : !!t.unread && <span className="dot" role="img" aria-label="Unread" />}
      <span className="who">{t.who || "(no recipient)"}{t.messages > 1 && <small>{t.messages}</small>}</span>
      <span className="when">{!!t.starred && <Star size={12} fill="currentColor" role="img" aria-label="Starred" />}<time dateTime={new Date(t.lastAt).toISOString()}>{shortDate(t.lastAt)}</time><Tag email={t.address} /></span>
      <Link
        href={href} className="subject" aria-current={open ? "true" : undefined}
        // Captured, because the link itself skips handlers when a key is held.
        onClickCapture={(e) => { if (selecting || e.metaKey || e.ctrlKey) e.preventDefault(), pick(); }}
      >
        {t.files.length > 0 && !picture && <Paperclip size={13} strokeWidth={1.8} role="img" aria-label="Has files" />}{t.subject}
      </Link>
      <p className="snippet">{t.snippet}</p>
      {picture && <img src={`/api/files/${picture.id}`} alt="" loading="lazy" decoding="async" />}
    </li>
  );
}

function BulkBar({ view, threads, picked, setPicked }: { view: View; threads: Thread[]; picked: Set<string>; setPicked: (ids: Set<string> | null) => void }) {
  const change = useChange();
  const toast = useToast();
  const chosen = threads.filter((t) => picked.has(t.id));
  const none = !chosen.length;
  const update = (c: Omit<Change, "ids">, said?: string) => {
    const ids = chosen.map((t) => t.id);
    const from = new Set(chosen.map((t) => t.folder));
    change.mutateAsync({ ids, ...c }).then(
      () => { setPicked(null); if (said) toast({ text: said, undo: from.size === 1 ? () => void change.mutateAsync({ ids, folder: [...from][0] }) : undefined }); },
      (e: Error) => toast({ text: e.message }),
    );
  };
  const move = (folder: string, name: string) => update({ folder }, `${plural(chosen.length, "conversation")} moved to ${name}`);
  const unread = chosen.some((t) => t.unread);
  return (
    <header className="bar bulk">
      <input type="checkbox" aria-label="Select all" checked={!none && chosen.length === threads.length} onChange={(e) => setPicked(new Set(e.target.checked ? threads.map((t) => t.id) : []))} />
      <strong>{chosen.length} selected</strong>
      {view !== "archive" && <IconButton label="Archive" disabled={none} onClick={() => move("archive", "Archive")}><Archive {...icon} /></IconButton>}
      {view !== "inbox" && <IconButton label="Move to inbox" disabled={none} onClick={() => move("inbox", "Inbox")}><Inbox {...icon} /></IconButton>}
      {view !== "trash" && <IconButton label="Trash" disabled={none} onClick={() => move("trash", "Trash")}><Trash2 {...icon} /></IconButton>}
      <IconButton label={unread ? "Mark read" : "Mark unread"} disabled={none} onClick={() => update({ unread: !unread })}>{unread ? <MailOpen {...icon} /> : <Envelope {...icon} />}</IconButton>
      <button type="button" className="button" onClick={() => setPicked(null)}>Done</button>
    </header>
  );
}

function Reader({ id, glance, back, newer, older }: { id: string; glance: boolean; back: string; newer?: () => void; older?: () => void }) {
  const { data: thread, error } = useConversation(id);
  const [, go] = useLocation();
  const { compose } = useShell();
  const change = useChange();
  const toast = useToast();
  const seen = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const ai = useMe().data!.ai;
  const summary = useMutation({ mutationFn: () => api<{ text: string }>("POST", `/threads/${id}/summary`, {}) });

  useEffect(() => {
    if (!thread || glance || seen.current) return;
    seen.current = true;
    heading.current?.focus({ preventScroll: true });
    if (thread.unread) change.mutate({ ids: [id], unread: false });
  }, [thread, change, id, glance]);

  // Awaited, not passed as callbacks: those are dropped once this screen is gone.
  const update = (c: Omit<Change, "ids">, said?: string, undo?: Omit<Change, "ids">) =>
    change.mutateAsync({ ids: [id], ...c }).then(
      () => said && toast({ text: said, undo: undo && (() => void update(undo)) }),
      (e: Error) => toast({ text: e.message }),
    );
  // Beside the list the next email opens, so a full inbox can be worked through. A phone goes back to its list.
  const leave = () => (phone() ? go(back) : (older ?? newer ?? (() => go(back)))());
  const move = (folder: string, said: string) => {
    if (!thread) return;
    update({ folder }, said, { folder: thread.folder });
    leave();
  };
  const last = thread?.messages.at(-1);
  const answer = (m = last, all = false) => thread && m && compose(reply(thread, m, all));
  const pass = () => thread && last && compose(forward(thread, last));
  const star = () => thread && update({ starred: !thread.starred });
  useKeys({ e: () => move("archive", "Archived"), "#": () => move("trash", "Moved to Trash"), r: () => answer(), a: () => answer(last, true), f: pass, s: star });

  if (error) return <main className="reader blank"><div><Problem error={error} /><Link href={back} className="button">Back to the list</Link></div></main>;
  if (!thread || !last) return <main className="reader" aria-busy="true" />;

  const inTrash = thread.folder === "trash";
  const removeForever = async () => {
    if (!confirm("Delete this conversation for good? This can't be undone.")) return;
    try {
      await api("DELETE", "/threads", { ids: [id] });
      leave();
      refreshMail();
    } catch (e) {
      toast({ text: (e as Error).message });
    }
  };
  const several = last.to.length + last.cc.length > 1;
  return (
    <main className="reader">
      <header className="bar">
        <Link href={back} className="icon-button back" aria-label="Back to the list"><ChevronLeft {...icon} size={24} /></Link>
        <div className="actions">
          {thread.folder === "inbox"
            ? <IconButton label="Archive (E)" onClick={() => move("archive", "Archived")}><Archive {...icon} /></IconButton>
            : <IconButton label={thread.folder === "spam" ? "Not spam" : "Move to inbox"} onClick={() => move("inbox", "Moved to Inbox")}><Inbox {...icon} /></IconButton>}
          {inTrash ? <button type="button" className="button danger" onClick={removeForever}>Delete for good</button> : <IconButton label="Trash (#)" onClick={() => move("trash", "Moved to Trash")}><Trash2 {...icon} /></IconButton>}
          <IconButton label="Reply (R)" className="reply" onClick={() => answer()}><Reply {...icon} /></IconButton>
          {several && <IconButton label="Reply all (A)" className="reply-all" onClick={() => answer(last, true)}><ReplyAll {...icon} /></IconButton>}
          <IconButton label="Forward (F)" className="forward" onClick={pass}><Forward {...icon} /></IconButton>
          <IconButton label={thread.starred ? "Remove star (S)" : "Star (S)"} className="star" aria-pressed={!!thread.starred} onClick={star}><Star {...icon} /></IconButton>
        </div>
        <span className="gap" />
        {thread.folder !== "spam" && !inTrash && <IconButton label="Spam" className="spam" onClick={() => move("spam", "Moved to Spam")}><OctagonAlert {...icon} /></IconButton>}
        <IconButton label="Mark unread" className="unread" onClick={() => { update({ unread: true }); go(back); }}><Envelope {...icon} /></IconButton>
        <IconButton label="Newer (K)" className="step" disabled={!newer} onClick={newer}><ChevronUp {...icon} /></IconButton>
        <IconButton label="Older (J)" className="step" disabled={!older} onClick={older}><ChevronDown {...icon} /></IconButton>
      </header>
      <div className="scroll">
        <article>
          <h1 ref={heading} tabIndex={-1}>{thread.subject}</h1>
          <p className="address-line"><Tag email={thread.address} />{thread.messages.some((m) => m.direction === "in") ? "Sent to" : "Sent from"} {thread.address}
            {ai && !summary.data && <button type="button" className="link" disabled={summary.isPending} onClick={() => summary.mutate()}>{summary.isPending ? "Reading" : "Summarise"}</button>}
          </p>
          <Problem error={summary.error} />
          {summary.data && <section className="summary" aria-label={`Summary by ${ai?.by}`}><p>{summary.data.text}</p><small>Written by {ai?.by}. Check anything important.</small></section>}
          {thread.messages.map((m, i) => <Letter key={m.id} message={m} mine={thread.address} thread={thread.id} open={i === thread.messages.length - 1} />)}
        </article>
      </div>
      {!inTrash && thread.folder !== "spam" && <QuickReply draft={reply(thread, last, false)} id={id} name={last.direction === "in" ? (last.fromName || last.fromEmail).split(" ")[0]! : names(last.to)} />}
    </main>
  );
}

/** Answers without leaving the email. What you type is kept in this browser until it is sent. */
function QuickReply({ draft, id, name }: { draft: Draft; id: string; name: string }) {
  const key = `inboxflare-reply-${id}`;
  const [text, setText] = useState(() => localStorage.getItem(key) ?? "");
  const [files, setFiles] = useState<File[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const { compose } = useShell();
  const toast = useToast();
  const write = (value: string) => {
    setText(value);
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  };
  const html = `<div>${lines(text)}</div>${draft.html}`;
  const send = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.set("message", JSON.stringify({ from: draft.from, to: draft.to, cc: [], bcc: [], subject: draft.subject, html, replyTo: draft.replyTo }));
      for (const f of files) form.append("file", f);
      return api("POST", "/send", form);
    },
    onSuccess: () => { localStorage.removeItem(key); setText(""); setFiles([]); toast({ text: "Sent" }); refreshMail(); },
  });
  const ai = useMe().data!.ai;
  // What is already typed becomes the note that says what the reply should be, and comes back with Undo.
  const draftIt = useMutation({
    mutationFn: async () => {
      const { text: written } = await api<{ text: string }>("POST", `/threads/${id}/draft`, { note: text });
      localStorage.setItem(key, written);
      return written;
    },
    onSuccess: (written) => { setText(written); toast({ text: `Draft by ${ai?.by}. Read it before you send`, undo: () => write(text) }); },
  });
  const busy = send.isPending || draftIt.isPending;
  const submit = (e: { preventDefault: () => void }) => (e.preventDefault(), (text.trim() || files.length) && !busy && send.mutate());
  const enlarge = () => {
    if (files.length && !confirm("The files you attached need to be added again in the larger window. Continue?")) return;
    compose({ ...draft, html });
    write("");
    setFiles([]);
  };
  return (
    <form className="quick" onSubmit={(e: FormEvent) => submit(e)}>
      {files.length > 0 && <ul className="attached">{files.map((f, i) => <li key={i}><span>{f.name}</span><small>{fileSize(f.size)}</small><button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x !== f))}><X size={14} aria-hidden /></button></li>)}</ul>}
      <Problem error={send.error ?? draftIt.error} />
      <div>
        <textarea
          rows={1} aria-label={`Reply to ${name}`} placeholder={`Reply to ${name}`} value={text} readOnly={busy} onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e); if (e.key === "Escape") e.currentTarget.blur(); }}
        />
        <input ref={picker} type="file" multiple hidden onChange={(e) => { setFiles([...files, ...(e.target.files ?? [])]); e.target.value = ""; }} />
        {ai && <IconButton label={draftIt.isPending ? `${ai.by} is writing` : `Write a reply with ${ai.by}. Type a few words first to steer it`} aria-busy={draftIt.isPending} disabled={busy} onClick={() => draftIt.mutate()}><PenLine {...icon} /></IconButton>}
        <IconButton label="Attach files" onClick={() => picker.current?.click()}><Paperclip {...icon} /></IconButton>
        <IconButton label="Write in a larger window" onClick={enlarge}><Maximize2 {...icon} size={16} /></IconButton>
        <button className="button primary" disabled={busy || !(text.trim() || files.length)}>{send.isPending ? "Sending" : "Send"}</button>
      </div>
    </form>
  );
}

const names = (list: { name: string; email: string }[]) => list.map((p) => p.name || p.email).join(", ");

function Letter({ message: m, mine, thread, open: startOpen }: { message: Message; mine: string; thread: string; open: boolean }) {
  const [images, setImages] = useState(false);
  const [open, setOpen] = useState(startOpen);
  const [original, setOriginal] = useState(false);
  const dark = useDark();
  const who = m.direction === "out" ? "You" : m.fromName || m.fromEmail;
  if (!open)
    return (
      <button type="button" className="older" aria-expanded="false" onClick={() => setOpen(true)}>
        <strong>{who}</strong><span>{m.text.split("\n").filter((l) => l && !l.startsWith(">")).join(" ").slice(0, 160)}</span><time>{shortDate(m.at)}</time>
      </button>
    );
  const others = [...m.to, ...m.cc].filter((p) => p.email !== mine);
  return (
    <section className="letter" aria-label={`Message from ${who}`}>
      <header>
        {m.direction === "in" ? <About name={m.fromName} email={m.fromEmail} except={thread} /> : <strong>You</strong>}
        <span className="email">{m.direction === "in" ? m.fromName && m.fromEmail : `to ${names([...m.to, ...m.cc])}`}</span>
        <time dateTime={new Date(m.at).toISOString()}>{longDate(m.at)}</time>
      </header>
      {m.direction === "in" && others.length > 0 && <p className="also">Also to {names(others)}</p>}
      {m.bcc.length > 0 && <p className="also">Bcc {names(m.bcc)}</p>}
      {!!m.unverified && <p className="notice warning">This may not really be from {m.fromEmail}. It failed that domain's own sender check.</p>}
      {!!m.remoteImages && !images && <p className="notice">Images are hidden because they can tell the sender you opened this. <button type="button" className="link" onClick={() => setImages(true)}>Show images</button></p>}
      {m.html ? <Frame src={`/api/messages/${m.id}/html?${new URLSearchParams({ ...(images && { images: "1" }), ...(dark && !original && { dark: "1" }) })}`} dark={dark && !original} title={`Message from ${who}`} /> : <div className="text">{m.text}</div>}
      {m.files.length > 0 && <ul className="files">{[...m.files].sort((a, b) => Number(isPicture(b)) - Number(isPicture(a))).map((f) => <li key={f.id} data-picture={isPicture(f) ? "" : undefined}><FileLink file={f}><strong>{f.name}</strong><small>{fileSize(f.size)}</small></FileLink></li>)}</ul>}
      {!!m.html && dark && <button type="button" className="link original" onClick={() => setOriginal(!original)}>{original ? "Show in dark" : "Show original colours"}</button>}
      {m.direction === "in" && <a className="link original" href={`/api/messages/${m.id}/original`} download>Download original</a>}
    </section>
  );
}

const FileLink = ({ file: f, children }: { file: Attachment; children: ReactNode }) => (
  <a href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">
    <span className="art">{isPicture(f) ? <img src={`/api/files/${f.id}`} alt="" loading="lazy" /> : <span className="paper"><FileText size={34} strokeWidth={1.2} aria-hidden /><b>{(/\.([a-z0-9]{1,4})$/i.exec(f.name)?.[1] ?? "file").toUpperCase()}</b></span>}</span>
    <span className="caption">{children}</span>
  </a>
);

/** The sender's name opens a card with their other mail and the files they sent. */
function About({ name, email, except }: { name: string; email: string; except: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="about" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)} onKeyDown={(e) => { if (open && e.key === "Escape") e.stopPropagation(), setOpen(false); }}>
      <button type="button" aria-expanded={open} title="Other mail and files" onClick={() => setOpen(!open)}>{name || email}<ChevronDown size={13} strokeWidth={2} aria-hidden /></button>
      {open && <Card name={name} email={email} except={except} />}
    </span>
  );
}

function Card({ name, email, except }: { name: string; email: string; except: string }) {
  const { data, error } = usePerson(email, except);
  return (
    <div className="card" tabIndex={-1} role="group" aria-label={`About ${name || email}`}>
      <strong>{name || email}</strong>
      <p>{email}{data?.since && <><br />Writes to you since {new Date(data.since).toLocaleDateString("en", { month: "long", year: "numeric" })}</>}</p>
      <Problem error={error} />
      {!!data?.threads.length && <><h3>Other mail</h3><ul>{data.threads.map((t) => <li key={t.id}><Link href={`/mail/${t.id}`}><span>{t.subject}</span><time>{shortDate(t.at)}</time></Link></li>)}</ul></>}
      {!!data?.files.length && <><h3>Files</h3><div className="card-files">{data.files.map((f) => <FileLink key={f.id} file={f}><small>{f.name}</small></FileLink>)}</div></>}
    </div>
  );
}

/** Same origin so its height can be read; the server's sandbox keeps scripts off. */
function Frame({ src, title, dark }: { src: string; title: string; dark: boolean }) {
  const [height, setHeight] = useState(120);
  const watcher = useRef<ResizeObserver>(undefined);
  useEffect(() => () => watcher.current?.disconnect(), []);
  return (
    <iframe
      key={src}
      src={src}
      data-original={dark ? undefined : ""}
      title={title}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      style={{ height }}
      onLoad={(e) => {
        const body = e.currentTarget.contentDocument?.body;
        if (!body) return;
        if (dark) darken(body.ownerDocument);
        const measure = () => setHeight(Math.min(20_000, body.scrollHeight + 16));
        watcher.current?.disconnect();
        watcher.current = new ResizeObserver(measure);
        watcher.current.observe(body);
        measure();
      }}
    />
  );
}

const prefixed = (prefix: string, subject: string) => (subject.toLowerCase().startsWith(prefix.toLowerCase()) ? subject : `${prefix} ${subject}`);
const lines = (text: string) => escapeHtml(text).replace(/\n/g, "<br>");
const quote = (intro: string, text: string) => `<div><br></div><div><br></div><div>${intro}</div><blockquote style="margin:8px 0 0;padding-left:12px;border-left:2px solid #c5ced8">${lines(text)}</blockquote>`;

function reply(thread: Conversation, m: Message, all: boolean): Draft {
  const to = m.direction === "out" ? m.to.map((p) => p.email) : [m.replyTo ?? m.fromEmail];
  const cc = all ? [...m.to, ...m.cc].map((p) => p.email).filter((e) => e.toLowerCase() !== thread.address && !to.includes(e)) : [];
  return {
    ...blankDraft(), from: thread.address, to, cc: [...new Set(cc)], subject: prefixed("Re:", m.subject), replyTo: m.id,
    html: quote(`On ${longDate(m.at)}, ${m.direction === "out" ? "I" : escapeHtml(m.fromName || m.fromEmail)} wrote:`, m.text),
  };
}

function forward(thread: Conversation, m: Message): Draft {
  const about = `Forwarded message\nFrom: ${m.fromName} <${m.fromEmail}>\nDate: ${longDate(m.at)}\nSubject: ${m.subject}\nTo: ${names(m.to)}`;
  return { ...blankDraft(), from: thread.address, subject: prefixed("Fwd:", m.subject), files: m.files, html: quote(lines(about), m.text) };
}
