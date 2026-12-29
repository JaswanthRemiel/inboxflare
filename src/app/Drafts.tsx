import { SquarePen } from "lucide-react";
import { useDrafts, usePeople } from "./api.ts";
import { plural, shortDate } from "./format.ts";
import { Empty, icon, IconButton, MenuButton, Problem, Tag, useShell } from "./ui.tsx";

const plain = (html: string) => new DOMParser().parseFromString(html.replace(/<(br|\/div|\/li)\b[^>]*>/g, " "), "text/html").body.textContent ?? "";

export function Drafts() {
  const drafts = useDrafts();
  const people = usePeople().data ?? [];
  const { compose } = useShell();
  const nameOf = (email: string) => people.find((p) => p.email === email)?.name || email;
  return (
    <>
      <section className="list" aria-label="Drafts">
        <header className="bar">
          <MenuButton />
          <div className="title"><h1>Drafts</h1>{drafts.data && <p>{plural(drafts.data.length, "draft")}</p>}</div>
          <IconButton label="New email" className="new" onClick={() => compose()}><SquarePen {...icon} /></IconButton>
        </header>
        <Problem error={drafts.error} />
        <ul className="rows">
          {drafts.data?.map((d) => (
            <li key={d.id} className="row">
              <span className="who">{d.to.map(nameOf).join(", ") || "No one yet"}</span>
              <span className="when">{shortDate(d.at!)}{d.from && <Tag email={d.from} />}</span>
              <button type="button" className="subject" onClick={() => compose(d)}>{d.subject || "(no subject)"}</button>
              <p className="snippet">{plain(d.html).slice(0, 200)}</p>
            </li>
          ))}
        </ul>
        {drafts.data?.length === 0 && <Empty title="No drafts">What you start writing is saved here as you type.</Empty>}
      </section>
      <main className="reader blank"><p>Choose a draft to keep writing</p></main>
    </>
  );
}
