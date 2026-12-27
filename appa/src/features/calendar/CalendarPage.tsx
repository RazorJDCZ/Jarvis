import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Cloud,
  Plus,
  RefreshCcw,
  Trash2
} from "lucide-react";
import { calendarApi, projectsApi, taskApi } from "../../services/appa";
import { Badge, Button, Card, Input, Modal, PageHeader, Select, TextArea, useToast } from "../../components/ui";
import type { CalendarEvent, CalendarEventInput, Project, Task } from "../../types/appa";
import { useAppaDataRefresh } from "../../hooks/useAppaDataChanged";
import { isoDateOrNull, validDate } from "../../utils/format";
import { organizerRequest } from "../today/organizerClient";
import {
  buildMonthGrid,
  calendarDate,
  calendarDateKey,
  groupItemsByDay,
  moveMonth,
  startOfMonth,
  type CalendarItem,
  type CalendarItemSource
} from "./calendar-model";

interface GoogleAgendaEvent {
  id: string;
  title: string;
  description?: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  source: string;
  etag?: string;
  reminders?: number[];
  editable?: boolean;
}

interface OrganizerCalendarData {
  events: GoogleAgendaEvent[];
  calendar: { accounts: Array<{ email: string }>; error: string; synced: number };
}

const empty: CalendarEventInput = { title: "", description: "", startAt: "", endAt: "" };
const weekdays = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const sourceLabels: Record<CalendarItemSource, string> = {
  evento: "Appa",
  google: "Google",
  tarea: "Tarea",
  recordatorio: "Aviso",
  proyecto: "Proyecto"
};
const sourceDots: Record<CalendarItemSource, string> = {
  evento: "bg-appa-gold",
  google: "bg-appa-blue",
  tarea: "bg-appa-green",
  recordatorio: "bg-amber-300",
  proyecto: "bg-violet-400"
};
const sourceChips: Record<CalendarItemSource, string> = {
  evento: "border-appa-gold/25 bg-appa-gold/10 text-appa-goldSoft",
  google: "border-appa-blue/25 bg-appa-blue/10 text-appa-blueSoft",
  tarea: "border-appa-green/25 bg-appa-green/10 text-appa-green",
  recordatorio: "border-amber-300/25 bg-amber-300/10 text-amber-200",
  proyecto: "border-violet-400/25 bg-violet-400/10 text-violet-200"
};

function localDateTimeValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${calendarDateKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function initialEvent(dayKey: string): CalendarEventInput {
  const now = new Date();
  const selectedToday = dayKey === calendarDateKey(now);
  const start = calendarDate(dayKey) ?? now;
  if (selectedToday) {
    start.setHours(now.getHours() + 1, 0, 0, 0);
  } else {
    start.setHours(9, 0, 0, 0);
  }
  const end = new Date(start);
  end.setHours(start.getHours() + 1);
  return { ...empty, startAt: localDateTimeValue(start), endAt: localDateTimeValue(end) };
}

function initialAllDayEvent(dayKey: string): CalendarEventInput {
  const start = calendarDate(dayKey) ?? new Date();
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { ...empty, startAt: calendarDateKey(start), endAt: calendarDateKey(end) };
}

function monthTitle(value: Date) {
  const title = new Intl.DateTimeFormat("es-EC", { month: "long", year: "numeric" }).format(value);
  return title.charAt(0).toUpperCase() + title.slice(1);
}

function fullDay(value: Date) {
  const label = new Intl.DateTimeFormat("es-EC", { weekday: "long", day: "numeric", month: "long" }).format(value);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function itemTime(item: CalendarItem) {
  if (item.allDay || /^\d{4}-\d{2}-\d{2}$/.test(item.at)) return "Todo el día";
  const date = calendarDate(item.at);
  return date ? new Intl.DateTimeFormat("es-EC", { hour: "2-digit", minute: "2-digit" }).format(date) : "Hora inválida";
}

export function CalendarPage() {
  const todayKey = calendarDateKey(new Date());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [googleEvents, setGoogleEvents] = useState<GoogleAgendaEvent[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [input, setInput] = useState<CalendarEventInput>(empty);
  const [viewMonth, setViewMonth] = useState(() => startOfMonth(new Date()));
  const [selectedDay, setSelectedDay] = useState(todayKey);
  const [editorOpen, setEditorOpen] = useState(false);
  const [saveTarget, setSaveTarget] = useState<"appa" | "google">("appa");
  const [allDay, setAllDay] = useState(false);
  const [recurrence, setRecurrence] = useState("");
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleStatus, setGoogleStatus] = useState("Consultando Google Calendar…");
  const toast = useToast();

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useAppaDataRefresh(["calendar", "tasks", "projects"], load);

  async function load(silent = false) {
    if (!silent) setRefreshing(true);
    const [eventResult, taskResult, projectResult, organizerResult] = await Promise.allSettled([
      calendarApi.list(),
      taskApi.list(),
      projectsApi.list(),
      organizerRequest<OrganizerCalendarData>("calendar_events")
    ]);
    if (eventResult.status === "fulfilled") setEvents(eventResult.value);
    if (taskResult.status === "fulfilled") setTasks(taskResult.value);
    if (projectResult.status === "fulfilled") setProjects(projectResult.value);

    if (organizerResult.status === "fulfilled") {
      const data = organizerResult.value;
      setGoogleEvents(data.events.filter((event) => event.source === "Google Calendar"));
      setGoogleConnected(data.calendar.accounts.length > 0);
      setGoogleStatus(
        data.calendar.error ||
        (data.calendar.accounts.length
          ? `${data.calendar.accounts.length} cuenta${data.calendar.accounts.length === 1 ? "" : "s"} sincronizada${data.calendar.accounts.length === 1 ? "" : "s"}`
          : "Google Calendar no está conectado")
      );
    } else {
      setGoogleConnected(false);
      setGoogleStatus("Abre Jarvis para sincronizar Google Calendar");
    }

    if ([eventResult, taskResult, projectResult].some((result) => result.status === "rejected") && !silent) {
      toast.push("No se pudieron actualizar todos los datos locales de la agenda.", "error");
    }
    if (!silent) setRefreshing(false);
  }

  function openEditor(dayKey = selectedDay) {
    setSelectedDay(dayKey);
    setInput(initialEvent(dayKey));
    setAllDay(false);
    setRecurrence("");
    setEditorOpen(true);
  }

  async function save() {
    if (!input.title.trim() || !input.startAt) {
      toast.push("Escribe un título y una fecha de inicio válidos.", "error");
      return;
    }
    const startAt = allDay ? input.startAt : isoDateOrNull(input.startAt);
    const endAt = allDay ? input.endAt : isoDateOrNull(input.endAt);
    if (!startAt || (input.endAt && !endAt) || (saveTarget === "google" && !endAt)) {
      toast.push("Revisa las fechas del evento.", "error");
      return;
    }
    if (endAt && validDate(endAt)!.getTime() <= validDate(startAt)!.getTime()) {
      toast.push("El final del evento no puede ser anterior al inicio.", "error");
      return;
    }
    try {
      setSaving(true);
      let savedDate: Date | null;
      if (saveTarget === "google") {
        if (!googleConnected) throw new Error("Conecta Google Calendar desde Jarvis primero.");
        const saved = await organizerRequest<GoogleAgendaEvent>("event_create", {
          title: input.title.trim(),
          description: input.description ?? "",
          start_at: startAt,
          end_at: endAt,
          all_day: allDay,
          reminders: [1440, 60],
          recurrence
        });
        setGoogleEvents((current) => [...current, saved].sort((a, b) => a.start_at.localeCompare(b.start_at)));
        savedDate = validDate(saved.start_at);
        toast.push("Evento guardado en Google Calendar por Jarvis.", "success");
      } else {
        const saved = await calendarApi.save(null, { ...input, title: input.title.trim(), startAt, endAt });
        setEvents((current) => [...current, saved].sort((a, b) => (validDate(a.startAt)?.getTime() ?? 0) - (validDate(b.startAt)?.getTime() ?? 0)));
        savedDate = validDate(saved.startAt);
        toast.push("Evento guardado en Appa.", "success");
      }
      if (savedDate) {
        setSelectedDay(calendarDateKey(savedDate));
        setViewMonth(startOfMonth(savedDate));
      }
      setEditorOpen(false);
      setInput(empty);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo guardar el evento.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function removeGoogleEvent(event: GoogleAgendaEvent) {
    if (!event.editable || !event.etag) return;
    if (!window.confirm(`¿Eliminar "${event.title}" de Google Calendar?`)) return;
    try {
      setSaving(true);
      await organizerRequest("event_delete", { event_id: event.id, etag: event.etag });
      setGoogleEvents((current) => current.filter((item) => item.id !== event.id));
      toast.push("Evento eliminado de Google Calendar.", "success");
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo eliminar el evento.", "error");
    } finally {
      setSaving(false);
    }
  }

  const items = useMemo<CalendarItem[]>(() => {
    const localItems = events.filter((event) => !event.completed).map((event) => ({
      key: `evento-${event.id}`,
      id: event.id,
      title: event.title,
      detail: event.description ?? "Evento guardado en Appa",
      at: event.startAt,
      endAt: event.endAt,
      source: "evento" as const
    }));
    const googleItems = googleEvents.map((event) => ({
      key: `google-${event.id}`,
      id: event.id,
      title: event.title,
      detail: event.description || "Google Calendar",
      at: event.start_at,
      endAt: event.end_at,
      allDay: event.all_day,
      source: "google" as const
    }));
    const dueTasks = tasks.filter((task) => !task.completed && task.dueDate).map((task) => ({
      key: `tarea-${task.id}`,
      id: task.id,
      title: task.title,
      detail: `${task.category} · prioridad ${task.priority}`,
      at: task.dueDate!,
      source: "tarea" as const
    }));
    const reminders = tasks.filter((task) => !task.completed && task.reminderAt).map((task) => ({
      key: `recordatorio-${task.id}`,
      id: task.id,
      title: task.title,
      detail: `Recordatorio · prioridad ${task.priority}`,
      at: task.reminderAt!,
      source: "recordatorio" as const
    }));
    const projectDates = projects.filter((project) => project.status !== "archived" && project.targetDate).map((project) => ({
      key: `proyecto-${project.id}`,
      id: project.id,
      title: project.name,
      detail: `Fecha objetivo · ${project.status}`,
      at: project.targetDate!,
      source: "proyecto" as const
    }));
    return [...localItems, ...googleItems, ...dueTasks, ...reminders, ...projectDates];
  }, [events, googleEvents, tasks, projects]);

  const monthDays = useMemo(() => buildMonthGrid(viewMonth), [viewMonth]);
  const itemsByDay = useMemo(() => groupItemsByDay(items), [items]);
  const selectedDate = calendarDate(selectedDay) ?? new Date();
  const selectedItems = itemsByDay.get(selectedDay) ?? [];
  const currentMonthPrefix = calendarDateKey(viewMonth).slice(0, 7);
  const monthItemCount = useMemo(
    () => new Set([...itemsByDay.entries()].filter(([key]) => key.startsWith(currentMonthPrefix)).flatMap(([, dayItems]) => dayItems.map((item) => item.key))).size,
    [itemsByDay, currentMonthPrefix]
  );

  function selectMonth(amount: number) {
    const next = moveMonth(viewMonth, amount);
    setViewMonth(next);
    setSelectedDay(calendarDateKey(next));
  }

  function goToday() {
    const now = new Date();
    setViewMonth(startOfMonth(now));
    setSelectedDay(calendarDateKey(now));
  }

  function selectDate(date: Date, key: string) {
    setSelectedDay(key);
    if (date.getMonth() !== viewMonth.getMonth() || date.getFullYear() !== viewMonth.getFullYear()) {
      setViewMonth(startOfMonth(date));
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Agenda unificada"
        title="Calendario"
        description="Tus eventos de Appa y Google, tareas, recordatorios y proyectos organizados por día."
        actions={
          <>
            <Button variant="secondary" onClick={() => void load()} disabled={refreshing}>
              <RefreshCcw className={refreshing ? "animate-spin" : ""} size={16} /> {refreshing ? "Actualizando…" : "Actualizar"}
            </Button>
            <Button variant="primary" onClick={() => openEditor()}><Plus size={16} /> Nuevo evento</Button>
          </>
        }
      />

      <section className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 max-[820px]:grid-cols-1">
        <Card className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 p-3">
          {(Object.keys(sourceLabels) as CalendarItemSource[]).map((source) => (
            <span className="inline-flex items-center gap-1.5 text-xs text-appa-muted" key={source}>
              <span className={`h-2 w-2 rounded-full ${sourceDots[source]}`} aria-hidden="true" /> {sourceLabels[source]}
            </span>
          ))}
        </Card>
        <Card className="flex items-center gap-2 p-3 text-xs text-appa-muted">
          <Cloud className={googleConnected ? "text-appa-green" : "text-amber-300"} size={15} />
          <span className="max-w-72 truncate" title={googleStatus}>{googleStatus}</span>
        </Card>
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)_310px] items-start gap-4 max-[1180px]:grid-cols-1">
        <Card className="min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-appa-blue/15 p-3 sm:p-4">
            <Button variant="icon" onClick={() => selectMonth(-1)} aria-label="Mes anterior"><ChevronLeft size={17} /></Button>
            <Button variant="icon" onClick={() => selectMonth(1)} aria-label="Mes siguiente"><ChevronRight size={17} /></Button>
            <h2 className="ml-1 min-w-44 text-lg font-semibold text-appa-soft">{monthTitle(viewMonth)}</h2>
            <Badge tone="blue"><CalendarDays size={13} /> {monthItemCount} elementos</Badge>
            <Button className="ml-auto" variant="ghost" onClick={goToday}>Hoy</Button>
          </div>

          <div className="appa-scroll overflow-x-auto">
            <div className="min-w-[680px]" role="grid" aria-label={`Calendario de ${monthTitle(viewMonth)}`}>
              <div className="grid grid-cols-7 border-b border-appa-blue/15 bg-appa-blue/[0.025]" role="row">
                {weekdays.map((day) => <div className="px-2 py-2 text-center font-tech text-[10px] uppercase tracking-[0.14em] text-appa-muted" role="columnheader" key={day}>{day}</div>)}
              </div>
              <div className="grid grid-cols-7">
                {monthDays.map((day) => {
                  const dayItems = itemsByDay.get(day.key) ?? [];
                  const isToday = day.key === todayKey;
                  const isSelected = day.key === selectedDay;
                  return (
                    <button
                      className={`group min-h-[132px] border-b border-r border-appa-blue/10 p-2 text-left align-top transition focus:z-10 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-appa-gold ${
                        isSelected ? "bg-appa-gold/[0.09] shadow-[inset_0_0_24px_rgba(255,54,88,0.05)]" : "hover:bg-appa-blue/[0.045]"
                      } ${day.inMonth ? "text-appa-soft" : "bg-black/10 text-appa-muted/45"}`}
                      type="button"
                      role="gridcell"
                      aria-selected={isSelected}
                      aria-label={`${fullDay(day.date)}, ${dayItems.length} elementos`}
                      onClick={() => selectDate(day.date, day.key)}
                      key={day.key}
                    >
                      <span className={`mb-2 grid h-7 w-7 place-items-center rounded-full text-xs font-semibold ${isToday ? "bg-appa-gold text-white shadow-glow" : isSelected ? "border border-appa-gold/35 text-appa-goldSoft" : ""}`}>
                        {day.date.getDate()}
                      </span>
                      <span className="grid gap-1">
                        {dayItems.slice(0, 3).map((item) => (
                          <span className={`block truncate rounded-sm border px-1.5 py-1 text-[10px] leading-3 ${sourceChips[item.source]}`} title={item.title} key={item.key}>
                            {itemTime(item) !== "Todo el día" ? `${itemTime(item)} · ` : ""}{item.title}
                          </span>
                        ))}
                        {dayItems.length > 3 ? <span className="px-1 text-[10px] font-semibold text-appa-muted">+{dayItems.length - 3} más</span> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>

        <Card className="overflow-hidden max-[1180px]:w-full">
          <div className="border-b border-appa-blue/15 p-4">
            <p className="font-tech text-[9px] uppercase tracking-[0.16em] text-appa-gold">Día seleccionado</p>
            <div className="mt-1 flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-appa-soft">{fullDay(selectedDate)}</h2>
              <Badge tone={selectedItems.length ? "gold" : "muted"}>{selectedItems.length}</Badge>
            </div>
          </div>
          <div className="appa-scroll grid max-h-[620px] gap-2 overflow-auto p-3">
            {selectedItems.length ? selectedItems.map((item) => (
              <article className="border border-appa-blue/12 bg-appa-blue/[0.025] p-3" key={item.key}>
                <div className="flex items-start justify-between gap-2">
                  <Badge className={sourceChips[item.source]} tone="muted">
                    <span className={`h-1.5 w-1.5 rounded-full ${sourceDots[item.source]}`} aria-hidden="true" /> {sourceLabels[item.source]}
                  </Badge>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-appa-muted"><Clock3 size={12} /> {itemTime(item)}</span>
                </div>
                <h3 className="mt-2 break-words text-sm font-semibold text-appa-soft">{item.title}</h3>
                {item.detail ? <p className="mt-1 break-words text-xs leading-5 text-appa-muted">{item.detail}</p> : null}
                {item.source === "google" && googleEvents.find((event) => event.id === item.id)?.editable ? (
                  <Button className="mt-2" variant="ghost" disabled={saving} onClick={() => {
                    const event = googleEvents.find((candidate) => candidate.id === item.id);
                    if (event) void removeGoogleEvent(event);
                  }}><Trash2 size={14} /> Eliminar de Google</Button>
                ) : null}
              </article>
            )) : (
              <div className="grid min-h-36 place-items-center px-3 text-center">
                <div>
                  <CalendarDays className="mx-auto mb-2 text-appa-muted/60" size={22} />
                  <p className="text-sm font-medium text-appa-soft">Día despejado</p>
                  <p className="mt-1 text-xs leading-5 text-appa-muted">No hay eventos, tareas ni recordatorios para esta fecha.</p>
                </div>
              </div>
            )}
          </div>
          <div className="border-t border-appa-blue/15 p-3">
            <Button className="w-full" variant="secondary" onClick={() => openEditor(selectedDay)}><Plus size={15} /> Añadir en este día</Button>
          </div>
        </Card>
      </section>

      <Modal open={editorOpen} title="Nuevo evento" onClose={() => !saving && setEditorOpen(false)}>
        <div className="grid gap-3">
          <label>Guardar en<Select value={saveTarget} onChange={(event) => setSaveTarget(event.target.value as "appa" | "google")}>
            <option value="appa">Appa, solo en esta PC</option>
            <option value="google" disabled={!googleConnected}>Google Calendar, sincronizado</option>
          </Select></label>
          <label>Título<Input autoFocus value={input.title} onChange={(event) => setInput({ ...input, title: event.target.value })} /></label>
          {saveTarget === "google" ? <label className="flex items-center gap-2"><input className="h-4 w-4" type="checkbox" checked={allDay} onChange={(event) => {
            const checked = event.target.checked;
            setAllDay(checked);
            setInput(checked ? { ...initialAllDayEvent(selectedDay), title: input.title, description: input.description } : { ...initialEvent(selectedDay), title: input.title, description: input.description });
          }} /> Todo el día</label> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Inicio<Input type={allDay ? "date" : "datetime-local"} value={input.startAt ?? ""} onChange={(event) => setInput({ ...input, startAt: event.target.value })} /></label>
            <label>Fin {allDay ? "(día siguiente)" : "opcional"}<Input type={allDay ? "date" : "datetime-local"} value={input.endAt ?? ""} onChange={(event) => setInput({ ...input, endAt: event.target.value })} /></label>
          </div>
          <label>Descripción<TextArea value={input.description ?? ""} onChange={(event) => setInput({ ...input, description: event.target.value })} /></label>
          {saveTarget === "google" ? <label>Repetición<Select value={recurrence} onChange={(event) => setRecurrence(event.target.value)}>
            <option value="">No se repite</option><option value="daily">Cada día</option><option value="weekly">Cada semana</option><option value="monthly">Cada mes</option>
          </Select></label> : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => setEditorOpen(false)} disabled={saving}>Cancelar</Button>
            <Button variant="primary" onClick={() => void save()} disabled={saving}><Plus size={16} /> {saving ? "Guardando…" : "Guardar evento"}</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
