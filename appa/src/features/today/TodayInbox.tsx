import { useEffect, useState } from "react";
import { ArrowLeft, ExternalLink, Inbox } from "lucide-react";
import { Badge, Button, Drawer } from "../../components/ui";
import { nativeInvoke } from "../../services/tauri/client";
import { shellApi } from "../../services/appa";
import { organizerRequest } from "./organizerClient";

export type InboxTab = "tasks" | "mail";
export type InboxTarget = { tab: InboxTab; id?: string; task?: Task };
export type Task = { id: string; title: string; notes?: string; due_date?: string; priority?: string; completed?: boolean };
type Mail = { id: string; subject: string; sender: string; state: string };
type MailDetail = { subject: string; sender: string; email: string; received: string; body: string; url: string };
type Page = { items: Array<Task | Mail>; total: number; error?: string };
const states: Record<string, string> = { reply: "Por responder", waiting: "Esperando respuesta", review: "Por revisar" };

function originalMail(item: MailDetail) {
  try {
    const url = new URL(item.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    if (!["mail.google.com", "outlook.office.com", "outlook.office365.com", "outlook.live.com"].includes(url.hostname)) return null;
    if (url.hostname === "mail.google.com" && item.email && url.pathname === "/mail/u/0/") {
      url.pathname = `/mail/u/${encodeURIComponent(item.email)}/`;
    }
    return url.href;
  } catch {
    return null;
  }
}

export function TodayInbox({ target, counts, focus, revision, close }: {
  target: InboxTarget | null;
  counts: Record<InboxTab, number>;
  focus: ReadonlySet<string>;
  revision: string;
  close: () => void;
}) {
  const [tab, setTab] = useState<InboxTab>("tasks");
  const [selected, setSelected] = useState<string>();
  const [task, setTask] = useState<Task>();
  const [mail, setMail] = useState<MailDetail>();
  const [list, setList] = useState<Page>();
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [requesting, setRequesting] = useState(false);
  const open = Boolean(target);

  useEffect(() => {
    if (!target) return;
    setTab(target.tab);
    setList(undefined);
    setSelected(target.id);
    setTask(target.task);
  }, [target]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setError("");
    setRequesting(false);
    const openedTab = target?.tab ?? tab;
    void organizerRequest<Page>(`inbox_${openedTab}`)
      .then((value) => { if (active) setList(value); })
      .catch((failure) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, [open, target]);

  useEffect(() => {
    if (!open || !revision || !list) return;
    void loadPage(tab);
  }, [revision]);

  useEffect(() => {
    setMail(undefined);
    setDetailError("");
    if (!open || tab !== "mail" || !selected) return;
    let active = true;
    nativeInvoke<MailDetail>("mail_request", { operation: "detail", id: selected, payload: null })
      .then((value) => { if (active) setMail(value); })
      .catch((failure) => { if (active) setDetailError(String(failure)); });
    return () => { active = false; };
  }, [open, tab, selected]);

  async function loadPage(next: InboxTab, append = false) {
    setRequesting(true);
    setError("");
    try {
      const value = await organizerRequest<Page>(`inbox_${next}`, undefined, String(append ? list?.items.length ?? 0 : 0));
      setList((current) => ({
        ...value, items: append ? [...(current?.items ?? []), ...value.items] : value.items,
      }));
    } catch (failure) {
      setError(String(failure));
    } finally {
      setRequesting(false);
    }
  }

  function switchTab(next: InboxTab) {
    if (next === tab) return;
    setSelected(undefined);
    setTask(undefined);
    setList(undefined);
    setTab(next);
    void loadPage(next);
  }

  const url = mail && originalMail(mail);
  return <Drawer open={open} title="Bandeja" onClose={close}>
    <div className="mb-4 flex gap-2" aria-label="Tipo de pendiente">
      <Button disabled={requesting || (!list && !error)} aria-pressed={tab === "tasks"} variant={tab === "tasks" ? "primary" : "secondary"} onClick={() => switchTab("tasks")}>Tareas <Badge tone="muted">{counts.tasks}</Badge></Button>
      <Button disabled={requesting || (!list && !error)} aria-pressed={tab === "mail"} variant={tab === "mail" ? "primary" : "secondary"} onClick={() => switchTab("mail")}>Correos <Badge tone="muted">{counts.mail}</Badge></Button>
    </div>
    <div className="grid min-h-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
      <div className={`appa-scroll max-h-[65vh] space-y-2 overflow-y-auto pr-1 ${selected ? "hidden sm:block" : ""}`}>
        {error && <><p role="alert" className="text-sm text-red-300">{error}</p><Button onClick={() => void loadPage(tab, Boolean(list))}>Reintentar</Button></>}
        {!list && !error && <p role="status" className="text-sm text-appa-muted">Cargando pendientes…</p>}
        {list?.error && <p className="text-xs text-appa-muted">{list.error}</p>}
        {list?.items.length === 0 && <p className="text-sm text-appa-muted">No tienes pendientes en esta pestaña.</p>}
        {list?.items.map((item) => <button type="button" key={item.id} onClick={() => { setSelected(item.id); setTask("title" in item ? item : undefined); }} aria-current={selected === item.id || undefined}
          className="focus-outline grid w-full gap-1 rounded border border-appa-blue/20 bg-appa-blue/5 px-3 py-2 text-left aria-[current=true]:border-appa-gold/50 hover:border-appa-gold/40">
          <strong className="break-words text-sm text-appa-soft">{"title" in item ? item.title : item.subject}</strong>
          <span className="flex flex-wrap items-center gap-2 text-xs text-appa-muted">{"title" in item ? item.due_date || "Sin fecha límite" : states[item.state] || "Por revisar"} {focus.has(item.id) && <Badge>En foco</Badge>}</span>
        </button>)}
        {list && list.items.length < list.total && <Button disabled={requesting} onClick={() => void loadPage(tab, true)}>Cargar más</Button>}
      </div>
      <section className={`min-w-0 space-y-3 rounded border border-appa-blue/20 bg-appa-blue/5 p-3 ${selected ? "" : "hidden sm:block"}`} aria-label="Ficha del pendiente">
        {selected ? <Button onClick={() => setSelected(undefined)}><ArrowLeft size={14} /> Volver a la lista</Button> : <p className="flex items-center gap-2 text-sm text-appa-muted"><Inbox size={16} /> Selecciona un pendiente</p>}
        {selected && tab === "tasks" && task && <>
          <h3 className="break-words font-semibold text-appa-soft">{task.title}</h3>
          <div className="flex flex-wrap gap-2"><Badge tone="muted">{task.due_date || "Sin fecha límite"}</Badge><Badge>Prioridad {task.priority || "media"}</Badge><Badge tone="green">{task.completed ? "Completada" : "Pendiente"}</Badge></div>
          <p className="whitespace-pre-wrap break-words text-sm">{task.notes || "Sin descripción."}</p>
          <Button onClick={() => { close(); window.dispatchEvent(new CustomEvent("appa-route", { detail: "tasks" })); }}>Ir a Tareas</Button>
        </>}
        {selected && tab === "mail" && <>
          {detailError && <p role="alert" className="text-sm text-red-300">{detailError}</p>}
          {!detailError && !mail && <p role="status">Cargando correo…</p>}
          {mail && <><h3 className="break-words font-semibold text-appa-soft">{mail.subject}</h3>
            <p className="break-words text-xs text-appa-muted">{mail.sender} · {new Date(mail.received).toLocaleString("es-EC")}</p>
            {url && <Button onClick={() => void shellApi.openUrl(url).catch((failure) => setDetailError(String(failure)))}><ExternalLink size={14} /> Abrir original</Button>}
            <p className="whitespace-pre-wrap break-words text-sm">{mail.body || "Sin texto disponible."}</p></>}
        </>}
      </section>
    </div>
  </Drawer>;
}
