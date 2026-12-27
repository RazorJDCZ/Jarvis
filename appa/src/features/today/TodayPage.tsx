import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, CalendarDays, Ellipsis, Inbox, Mail, RefreshCw, ListTodo, Settings2 } from "lucide-react";
import { Badge, Button, Card, Drawer, Input, PageHeader, TextArea, useToast } from "../../components/ui";
import { shellApi } from "../../services/appa";
import { useAppaDataRefresh } from "../../hooks/useAppaDataChanged";
import { organizerRequest } from "./organizerClient";
import { TodayInbox, type InboxTarget, type Task } from "./TodayInbox";

interface Proposal { id: string; revision: string; title: string; quote: string; warning: string; start_at: string; end_at: string; all_day: boolean; reminders: number[]; published?: unknown }
interface ProposalPage { items: Proposal[]; has_more: boolean }
interface Priority { title: string; reason: string; source: string; task_id?: string; mail_id?: string; version?: string; draft?: string; can_schedule?: boolean }
interface ProJob { id: string; title: string; status: string; summary: string; files: string[]; decision?: string }
interface Delivery { id: string; title: string; due: string; steps: string[]; slots: {title: string; start_at: string}[]; state: string; selected?: number[]; result?: {task:{id:string}; event_ids:string[]} }
interface AgendaEvent {
  id: string; event_id?: string; title: string; description?: string; start_at: string;
  end_at: string; all_day: boolean; source: string; etag?: string; reminders?: number[];
  editable?: boolean;
}
interface TodayData {
  priorities: Priority[];
  tasks: Task[];
  inbox_counts: { tasks: number; mail: number };
  events: AgendaEvent[];
  captures: Array<{ id: string; text: string; due_at?: string }>;
  calendar: { accounts: Array<{ email: string }>; error: string; synced: number };
  appa: { error?: string; synced?: number };
  recovery: { backups: Array<{ name: string; created: number }> };
  followup_settings: { enabled: boolean; after_days: number; repeat_hours: number };
}
const when = (value: string) => value.length === 10 ? value : new Date(value).toLocaleString("es-EC");
const editTime = (value: string, allDay: boolean) => !value ? "" : allDay ? value : new Date(new Date(value).getTime() - 5 * 3600000).toISOString().slice(0, 16);

function ProposalCard({ proposal, saved, focusMail }: { proposal: Proposal; saved: () => Promise<void>; focusMail?: string }) {
  const [title, setTitle] = useState(proposal.title);
  const [allDay, setAllDay] = useState(proposal.all_day);
  const [start, setStart] = useState(editTime(proposal.start_at, proposal.all_day));
  const [end, setEnd] = useState(editTime(proposal.end_at, proposal.all_day));
  const [reminders, setReminders] = useState(proposal.reminders.join(","));
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function publish(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await organizerRequest(focusMail ? "focus_calendar" : "publish", { title, all_day: allDay, start_at: allDay ? start : start + ":00-05:00", end_at: allDay ? end : end + ":00-05:00", reminders: reminders ? reminders.split(",").map(Number) : [], revision: proposal.revision }, focusMail || proposal.id);
      toast.push("Evento guardado en Google Calendar.", "success"); await saved();
    } catch (error) { toast.push(String(error), "error"); } finally { setBusy(false); }
  }
  return <Card className="space-y-3 p-4"><form onSubmit={(e) => void publish(e)} className="space-y-3">
    <h3 className="font-semibold">{proposal.title}</h3>
    {proposal.quote && <p>Correo: “{proposal.quote}”</p>}
    <p className="text-sm text-amber-200">{proposal.warning}</p>
    <label className="block">Título<Input aria-label="Título del evento" required maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
    <label className="flex items-center gap-2"><input style={{ width: 18, height: 18, minHeight: 18, flex: "0 0 18px", margin: 0 }} type="checkbox" checked={allDay} onChange={(e) => { setAllDay(e.target.checked); setStart(""); setEnd(""); }} /> <span>Todo el día</span></label>
    <div className="grid gap-3 md:grid-cols-2">
      <label>Inicio<Input required type={allDay ? "date" : "datetime-local"} value={start} onChange={(e) => setStart(e.target.value)} /></label>
      <label>Fin {allDay && "(día siguiente)"}<Input required type={allDay ? "date" : "datetime-local"} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
    </div>
    <p className="text-xs text-slate-400">Horas de Ecuador continental (UTC−5).</p>
    <label className="block">Avisos, minutos antes separados por coma<Input value={reminders} onChange={(e) => setReminders(e.target.value)} /></label>
    <div className="flex gap-2"><Button disabled={busy} type="submit">{proposal.published ? "Actualizar evento en Calendar" : "Guardar en Calendar"}</Button>
    {!focusMail && <Button disabled={busy} type="button" onClick={async () => { setBusy(true); try { await organizerRequest("dismiss", undefined, proposal.id); await saved(); } catch (error) { toast.push(String(error), "error"); } finally { setBusy(false); } }}>Descartar</Button>}</div>
  </form></Card>;
}

function EventEditor({ item, close, saved }: { item: AgendaEvent; close: () => void; saved: () => Promise<void> }) {
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? "");
  const [allDay, setAllDay] = useState(item.all_day);
  const [start, setStart] = useState(editTime(item.start_at, item.all_day));
  const [end, setEnd] = useState(editTime(item.end_at, item.all_day));
  const [reminders, setReminders] = useState((item.reminders ?? []).join(","));
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function update(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await organizerRequest("event_update", {
        event_id: item.id, etag: item.etag, title, description, all_day: allDay,
        start_at: allDay ? start : start + ":00-05:00",
        end_at: allDay ? end : end + ":00-05:00",
        reminders: reminders ? reminders.split(",").map((value) => Number(value.trim())) : []
      });
      toast.push("Evento actualizado en el calendario Jarvis.", "success");
      await saved(); close();
    } catch (error) { toast.push(error instanceof Error ? error.message : String(error), "error"); }
    finally { setBusy(false); }
  }
  return <div role="dialog" aria-modal="true" aria-label="Editar evento de Jarvis" className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6">
    <Card className="max-h-[90vh] w-full max-w-2xl overflow-auto p-6"><form onSubmit={(event) => void update(event)} className="space-y-3">
      <h2 className="text-lg font-semibold">Editar evento guardado por Jarvis</h2>
      <label className="block">Título<Input required maxLength={300} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="block">Descripción<TextArea maxLength={4000} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      <label className="flex items-center gap-2"><input style={{ width: 18, height: 18, minHeight: 18, flex: "0 0 18px", margin: 0 }} type="checkbox" checked={allDay} onChange={(event) => { setAllDay(event.target.checked); setStart(""); setEnd(""); }} /> <span>Todo el día</span></label>
      <div className="grid gap-3 md:grid-cols-2"><label>Inicio<Input required type={allDay ? "date" : "datetime-local"} value={start} onChange={(event) => setStart(event.target.value)} /></label><label>Fin {allDay && "(día siguiente)"}<Input required type={allDay ? "date" : "datetime-local"} value={end} onChange={(event) => setEnd(event.target.value)} /></label></div>
      <label className="block">Avisos, minutos antes separados por coma<Input value={reminders} onChange={(event) => setReminders(event.target.value)} /></label>
      <p className="text-sm text-amber-200">Appa volverá a comprobar la versión de Google antes de guardar. Si cambió en otro dispositivo, la edición se detendrá.</p>
      <div className="flex gap-2"><Button type="submit" disabled={busy}>Guardar cambios</Button><Button type="button" disabled={busy} onClick={close}>Cancelar</Button></div>
    </form></Card>
  </div>;
}

export function TodayPage() {
  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [capture, setCapture] = useState("");
  const [captureId, setCaptureId] = useState(() => crypto.randomUUID());
  const [editing, setEditing] = useState<AgendaEvent | null>(null);
  const [inbox, setInbox] = useState<InboxTarget | null>(null);
  const [proOpen, setProOpen] = useState(false);
  const [jobs, setJobs] = useState<ProJob[]>([]);
  const [deliveryFor, setDeliveryFor] = useState<Priority>();
  const [delivery, setDelivery] = useState<Delivery>();
  const [selectedSlots, setSelectedSlots] = useState<number[]>([]);
  const [studyOpen, setStudyOpen] = useState(false);
  const [actionsFor, setActionsFor] = useState<string>();
  const [focusProposal, setFocusProposal] = useState<{ item: Proposal; mail: string } | null>(null);
  const [draft, setDraft] = useState<{ title: string; text: string } | null>(null);
  const [showProposals, setShowProposals] = useState(false);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [moreProposals, setMoreProposals] = useState(false);
  const [proposalError, setProposalError] = useState("");
  const [proposalsLoading, setProposalsLoading] = useState(false);
  const pendingRead = useRef<Promise<void> | null>(null);
  const proposalRequest = useRef(0);
  const revision = useRef("");
  const [inboxRevision, setInboxRevision] = useState("");
  const toast = useToast();
  const load = useCallback(() => {
    if (pendingRead.current) return pendingRead.current;
    const read = organizerRequest<TodayData>("overview")
      .then((value) => { setData(value); setError(""); })
      .catch((failure) => setError(String(failure)))
      .finally(() => { pendingRead.current = null; });
    pendingRead.current = read;
    return read;
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function check() {
      if (active && !document.hidden) {
        try {
          const value = JSON.stringify(await organizerRequest("changes"));
          if (active && value !== revision.current) {
            revision.current = value;
            await load();
            if (active) setInboxRevision(value);
            if (proOpen) await loadPro();
          }
        } catch {
          if (active) await load();
        }
      }
      if (active) timer = window.setTimeout(check, 4500);
    }
    function becomingVisible() {
      if (!document.hidden) { revision.current = ""; void load(); }
    }
    timer = window.setTimeout(check, 4500);
    document.addEventListener("visibilitychange", becomingVisible);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", becomingVisible);
    };
  }, [load, proOpen]);
  useAppaDataRefresh(["tasks", "calendar", "inbox"], load);

  async function loadAfterWrite() {
    await pendingRead.current;
    await load();
  }

  async function loadProposals(offset = 0) {
    const request = ++proposalRequest.current;
    setProposalsLoading(true);
    setProposalError("");
    try {
      const result = await organizerRequest<ProposalPage>("proposals", undefined, String(offset));
      if (request !== proposalRequest.current) return;
      setProposals((current) => offset ? [...current, ...result.items] : result.items);
      setMoreProposals(result.has_more);
    } catch (failure) {
      if (request === proposalRequest.current) setProposalError(String(failure));
    } finally {
      if (request === proposalRequest.current) setProposalsLoading(false);
    }
  }

  async function reviewSaved() {
    await Promise.all([loadAfterWrite(), showProposals ? loadProposals() : Promise.resolve()]);
  }

  async function loadPro() {
    try { setJobs((await organizerRequest<{ jobs: ProJob[] }>("pro_jobs")).jobs); }
    catch (failure) { toast.push(String(failure), "error"); }
  }

  async function proposeDelivery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const due = new FormData(event.currentTarget).get("due");
    await run(async () => {
      const value = await organizerRequest<Delivery>("delivery_prepare", {
        due, title: deliveryFor?.title || "", mail_id: deliveryFor?.mail_id || null,
      });
      setDelivery(value);
      setSelectedSlots(value.slots.map((_, index) => index));
    }, false);
  }

  async function saveDelivery() {
    if (!delivery) return;
    await run(async () => {
      const saved = await organizerRequest<Delivery>("delivery_approve", { slots: selectedSlots }, delivery.id);
      setDelivery(saved);
      toast.push("Plan guardado en Appa.", "success");
    });
  }

  async function actOnMail(item: Priority, action: "draft" | "schedule" | "snooze" | "dismiss" | "watch") {
    setActionsFor(undefined);
    if (action === "draft" && item.draft) { setDraft({ title: item.title, text: item.draft }); return; }
    await run(async () => {
      const response = await organizerRequest<{ proposal?: Proposal; draft?: string }>(
        "focus_mail", { action, version: item.version }, item.mail_id,
      );
      if (response.proposal && item.mail_id) setFocusProposal({ item: response.proposal, mail: item.mail_id });
      if (response.draft) setDraft({ title: item.title, text: response.draft });
      if (action === "snooze") toast.push("Correo pospuesto 24 horas.", "success");
      if (action === "dismiss") toast.push("Correo retirado de En foco.", "success");
      if (action === "watch") toast.push("Jarvis avisará si llega una respuesta.", "success");
    }, action !== "schedule" && action !== "watch");
  }
  async function run(action: () => Promise<void>, reload = true) { setBusy(true); try { await action(); if (reload) await loadAfterWrite(); } catch (failure) { toast.push(String(failure), "error"); } finally { setBusy(false); } }
  async function study(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const fields = Object.fromEntries(new FormData(e.currentTarget));
    await run(async () => {
      const result = await organizerRequest<{ slots: Proposal[]; missing: number; warning: string }>("study", {
        ...fields, sessions: Number(fields.sessions), minutes: Number(fields.minutes),
        start_hour: Number(fields.start_hour), end_hour: Number(fields.end_hour),
      });
      toast.push(`${result.slots.length} sesiones propuestas; faltan ${result.missing}. ${result.warning}`, "success");
      setStudyOpen(false);
      setShowProposals(true);
      await loadProposals();
    });
  }
  const mailActions = actionsFor ? data?.priorities.find((item) => item.mail_id === actionsFor) : undefined;
  const compactButton = "min-h-8 gap-1.5 px-2.5 text-xs";
  return <div className="space-y-5">
    <PageHeader eyebrow="JARVIS + APPA" title="Hoy" description="Tus compromisos, ideas y próximos pasos." />
    <div className="flex flex-wrap gap-2.5">
      <Button className={compactButton} disabled={busy} onClick={() => void run(async () => { await organizerRequest("refresh"); if (showProposals) await loadProposals(); })}><RefreshCw size={14} /> Actualizar agenda</Button>
      <Button className={compactButton} variant="ghost" onClick={() => void run(async () => { await shellApi.openUrl("http://127.0.0.1:8765/organizer"); }, false)}><Settings2 size={14} /> Conexiones y avisos</Button>
      <Button className={compactButton} variant="ghost" onClick={() => { setProOpen(true); void loadPro(); }}>Encargos Pro</Button>
      <Button className={compactButton} variant="ghost" onClick={() => void run(() => shellApi.openUrl("http://127.0.0.1:8765/organizer?brief=1"), false)}>Antes de salir</Button>
      <Button className={compactButton} variant="ghost" onClick={() => void run(() => shellApi.openUrl("http://127.0.0.1:8765/organizer?move=1"), false)}>Reacomodar agenda</Button>
    </div>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {data && <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">En foco</h2>
        <div className="flex flex-wrap gap-2.5"><Button className={compactButton} onClick={() => setInbox({ tab: "tasks" })}><ListTodo size={14} /> Tareas <Badge tone="muted">{data.inbox_counts.tasks}</Badge></Button><Button className={compactButton} onClick={() => setInbox({ tab: "mail" })}><Mail size={14} /> Correos <Badge tone="muted">{data.inbox_counts.mail}</Badge></Button></div>
      </div>
      {!data.priorities.length && <p className="text-sm text-appa-muted">Sin prioridades por ahora.</p>}
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15.5rem),1fr))]">
        {data.priorities.map((item, index) => {
          const task = data.tasks.find((entry) => entry.id === item.task_id);
          return <article className="flex min-w-0 flex-col gap-2.5 rounded border border-appa-blue/20 bg-appa-blue/[0.05] p-4" key={item.mail_id || item.task_id || index}>
            <div className="flex min-h-7 items-center justify-between gap-3">
              <Badge tone="blue">{item.source}</Badge>
              {item.mail_id && <Button className="h-7 min-h-7 w-8 px-0" variant="ghost" aria-label={`Acciones de ${item.title}`} aria-haspopup="dialog" onClick={() => setActionsFor(item.mail_id)}><Ellipsis size={17} /></Button>}
            </div>
            <h3 className="break-words text-sm font-semibold leading-snug text-appa-soft">{item.title}</h3>
            <p className="mb-1 text-xs leading-relaxed text-appa-muted">{item.reason}</p>
            {item.task_id && <Button className={`mt-auto self-start ${compactButton}`} onClick={() => setInbox({ tab: "tasks", id: item.task_id, task })}>Ver tarea</Button>}
            {item.mail_id && <div className="mt-auto flex flex-wrap items-center gap-2">
              <Button className={compactButton} onClick={() => setInbox({ tab: "mail", id: item.mail_id })}><Mail size={14} /> Abrir correo</Button>
              {item.can_schedule && <Button className={compactButton} variant="ghost" disabled={busy} onClick={() => void actOnMail(item, "schedule")}><CalendarDays size={14} /> Agendar</Button>}
            </div>}
          </article>;
        })}
      </div>
    </Card>}
    <div className="grid items-stretch gap-4 lg:grid-cols-2">
    <Card className="appa-scroll h-[21rem] space-y-3 overflow-y-auto p-4"><h2 className="font-semibold">Captura rápida</h2><form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await organizerRequest("capture", { text: capture, request_id: captureId }); setCapture(""); setCaptureId(crypto.randomUUID()); toast.push("Captura guardada.", "success"); }); }}><Input aria-label="Idea o pendiente" required maxLength={2000} value={capture} onChange={(e) => setCapture(e.target.value)} placeholder="Una idea o algo que no quieres olvidar…" /><Button disabled={busy}>Guardar</Button></form>
      {data?.captures.map(c => <div key={c.id} className="flex items-center justify-between gap-3"><p>{c.text}{c.due_at && ` · ${when(c.due_at)}`}</p><Button disabled={busy} onClick={() => void run(async () => { await organizerRequest("complete", undefined, c.id); })}>Hecho</Button></div>)}
    </Card>
    <Card className="flex h-[21rem] flex-col"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-appa-blue/20 px-4 py-3"><h2 className="font-semibold">Agenda próxima</h2><Button className={compactButton} variant="ghost" disabled={busy} onClick={() => setStudyOpen(true)}><BookOpen size={14} /> Planificar estudio</Button></div>
      <div role="region" aria-label="Próximos eventos" tabIndex={0} className="appa-scroll focus-outline min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
        {data?.calendar.error && <p className="text-amber-200">{data.calendar.error}</p>}
        {data && !data.calendar.accounts.length && <p className="text-sm text-appa-muted">Google Calendar todavía no está conectado.</p>}
        {data?.events.map(e => <div className="flex items-center justify-between gap-3 border-b border-appa-blue/15 pb-2" key={e.id}><p className="break-words text-sm">{e.title}<br/><span className="text-xs text-appa-muted">{when(e.start_at)} · {e.source}</span></p>{e.editable && e.etag && <Button disabled={busy} onClick={() => setEditing(e)}>Editar</Button>}</div>)}
      </div>
    </Card>
    </div>
    <Card className="space-y-3 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">Fechas para revisar</h2><Button aria-expanded={showProposals} onClick={() => { setShowProposals(!showProposals); if (!showProposals) void loadProposals(); }}><Inbox size={15} /> {showProposals ? "Ocultar propuestas" : "Ver propuestas"}</Button></div>
      {showProposals && <>
        {proposalError && <p role="alert" className="text-red-300">{proposalError}</p>}
        {proposalsLoading && <p role="status" className="text-sm text-appa-muted">Cargando propuestas…</p>}
        {!proposalError && !proposalsLoading && !proposals.length && <p className="text-sm text-appa-muted">No hay fechas pendientes de revisión.</p>}
        {proposals.map(p => <ProposalCard key={p.id + p.revision} proposal={p} saved={reviewSaved} />)}
        {moreProposals && <Button disabled={proposalsLoading} onClick={() => void loadProposals(proposals.length)}>Cargar más</Button>}
      </>}
    </Card>
    <Drawer open={studyOpen} title="Planificar estudio" onClose={() => setStudyOpen(false)}>
      <form onSubmit={(e) => void study(e)} className="space-y-5 text-sm">
        <div className="grid gap-4 rounded border border-appa-blue/20 bg-appa-blue/[0.04] p-4">
          <label className="grid gap-1.5 font-medium">Materia o entrega<Input name="title" required maxLength={200} placeholder="Por ejemplo, examen de cálculo" /></label>
          <label className="grid max-w-xs gap-1.5 font-medium">Fecha límite<Input name="deadline" type="date" required /></label>
        </div>
        <div className="grid grid-cols-2 gap-4 rounded border border-appa-blue/20 bg-appa-blue/[0.04] p-4">
          <label className="grid gap-1.5">Sesiones<Input name="sessions" type="number" min={1} max={20} defaultValue={3} required /></label>
          <label className="grid gap-1.5">Minutos por sesión<Input name="minutes" type="number" min={15} max={180} defaultValue={45} required /></label>
          <label className="grid gap-1.5">Desde las<Input name="start_hour" type="number" min={0} max={22} defaultValue={16} required /></label>
          <label className="grid gap-1.5">Hasta las<Input name="end_hour" type="number" min={1} max={23} defaultValue={20} required /></label>
          <p className="col-span-2 text-xs leading-relaxed text-appa-muted">Lunes a viernes, hora de Ecuador. Podrás revisar las sesiones antes de agendarlas.</p>
        </div>
        <div className="flex justify-end gap-3"><Button type="button" variant="ghost" onClick={() => setStudyOpen(false)}>Cancelar</Button><Button type="submit" variant="primary" disabled={busy}>Proponer sesiones</Button></div>
      </form>
    </Drawer>
    {data && <Card className="space-y-3 p-4"><h2 className="font-semibold">Seguimiento y recuperación</h2><p>Seguimiento de correos: {data.followup_settings.enabled ? `tras ${data.followup_settings.after_days} días, cada ${data.followup_settings.repeat_hours} horas` : "desactivado"}. Puedes ajustarlo en la página de configuración de avisos.</p><p>{data.recovery.backups.length ? `Último respaldo cifrado: ${new Date(data.recovery.backups[0].created * 1000).toLocaleString()}` : "Primer respaldo pendiente"}</p><Button disabled={busy} onClick={() => void run(async () => { await organizerRequest("backup"); toast.push("Respaldo creado.", "success"); })}>Crear respaldo ahora</Button></Card>}
    {editing && <EventEditor item={editing} close={() => setEditing(null)} saved={loadAfterWrite} />}
    {data && <TodayInbox target={inbox} counts={data.inbox_counts} focus={new Set(data.priorities.flatMap((item) => [item.mail_id, item.task_id].filter((id): id is string => Boolean(id))))} revision={inboxRevision} close={() => setInbox(null)} />}
    <Drawer open={Boolean(mailActions)} title="Acciones del correo" onClose={() => setActionsFor(undefined)}>
      {mailActions && <div className="grid gap-3">
        <h3 className="mb-1 break-words font-semibold">{mailActions.title}</h3>
        <Button className="justify-start" disabled={busy} onClick={() => void actOnMail(mailActions, "draft")}>{mailActions.draft ? "Ver borrador" : "Preparar borrador"}</Button>
        <Button className="justify-start" disabled={busy} onClick={() => void actOnMail(mailActions, "snooze")}>Posponer 24 horas</Button>
        <Button className="justify-start" disabled={busy} onClick={() => void actOnMail(mailActions, "watch")}>Avisarme si responden</Button>
        <Button className="justify-start" onClick={() => { setActionsFor(undefined); setDeliveryFor(mailActions); setDelivery(undefined); }}>Plan de entrega</Button>
        <Button className="justify-start" variant="ghost" disabled={busy} onClick={() => void actOnMail(mailActions, "dismiss")}>Descartar de En foco</Button>
      </div>}
    </Drawer>
    <Drawer open={proOpen} title="Encargos Pro" onClose={() => setProOpen(false)}>
      <div className="space-y-3">
        {!jobs.length && <p className="text-sm text-appa-muted">Los encargos de Jarvis Pro aparecerán aquí.</p>}
        {jobs.map(job => <details key={job.id} className="rounded border border-appa-blue/25 bg-appa-blue/5 p-3">
          <summary className="cursor-pointer break-words font-semibold">{job.title} <Badge>{({ running: "En curso", completed: "Terminado", needs_input: "Espera tu decisión", interrupted: "Interrumpido", failed: "Necesita revisión" } as Record<string,string>)[job.status] || job.status}</Badge></summary>
          <div className="mt-3 space-y-2 text-sm">
            <p className="whitespace-pre-wrap break-words">{job.summary}</p>
            {job.decision && <p className="text-amber-200">{job.decision}</p>}
            {job.files.length > 0 && <ul className="list-disc break-all pl-5">{job.files.map(file => <li key={file}>{file}</li>)}</ul>}
            {job.status !== "running" && /^[a-f0-9]{32}$/.test(job.id) && <Button onClick={() => void run(() => shellApi.openUrl(`http://127.0.0.1:8765/?resume_pro=${job.id}`), false)}>Retomar en Jarvis</Button>}
          </div>
        </details>)}
      </div>
    </Drawer>
    <Drawer open={Boolean(deliveryFor)} title="Plan de entrega" onClose={() => setDeliveryFor(undefined)}>
      {deliveryFor && !delivery && <form className="space-y-3" onSubmit={(event) => void proposeDelivery(event)}>
        <h3 className="break-words font-semibold">{deliveryFor.title}</h3>
        <label className="grid gap-2">Fecha límite<Input type="date" name="due" required defaultValue={/^\d{4}-\d{2}-\d{2}$/.test(deliveryFor.reason) ? deliveryFor.reason : ""} /></label>
        <Button type="submit" disabled={busy}>Proponer plan</Button>
      </form>}
      {delivery && <div className="space-y-3">
        <h3 className="break-words font-semibold">{delivery.title} · {delivery.due}</h3>
        <ol className="list-decimal space-y-1 pl-5 text-sm">{delivery.steps.map(step => <li key={step}>{step}</li>)}</ol>
        {delivery.state === "saved" && delivery.result ? <Button onClick={() => {
          setDeliveryFor(undefined);
          window.dispatchEvent(new CustomEvent("appa-open-jarvis-record", { detail: { kind: "tasks", id: delivery.result?.task.id } }));
        }}>Ver tarea guardada</Button> : <>
          {delivery.slots.map((slot, index) => <label className="flex items-start gap-3 text-sm" key={slot.start_at}>
            <input className="h-4 min-h-0 w-4" type="checkbox" checked={selectedSlots.includes(index)} onChange={event => setSelectedSlots(current => event.target.checked ? [...current, index] : current.filter(item => item !== index))} />
            <span>{when(slot.start_at)} · {slot.title}</span>
          </label>)}
          <Button variant="primary" disabled={busy} onClick={() => void saveDelivery()}>Guardar selección en Appa</Button>
        </>}
      </div>}
    </Drawer>
    <Drawer open={Boolean(focusProposal)} title="Revisar fecha para Calendar" onClose={() => setFocusProposal(null)}>
      {focusProposal && <ProposalCard proposal={focusProposal.item} focusMail={focusProposal.mail} saved={async () => { setFocusProposal(null); await reviewSaved(); }} />}
    </Drawer>
    <Drawer open={Boolean(draft)} title="Borrador guardado en Jarvis" onClose={() => setDraft(null)}>
      {draft && <><h3 className="mb-3 font-semibold">{draft.title}</h3><p className="mb-3 whitespace-pre-wrap break-words text-sm">{draft.text}</p><Button onClick={() => { setDraft(null); window.dispatchEvent(new CustomEvent("appa-route", { detail: "mail" })); }}>Revisar en Correos</Button></>}
    </Drawer>
  </div>;
}
