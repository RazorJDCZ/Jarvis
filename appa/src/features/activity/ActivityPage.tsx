import { useEffect, useMemo, useState } from "react";
import { Bell, Check, Filter, RefreshCcw } from "lucide-react";
import { activityApi, taskApi } from "../../services/appa";
import { Badge, Button, Card, EmptyState, PageHeader, Select, useToast } from "../../components/ui";
import type { ActivityEvent, Task } from "../../types/appa";
import { useAppaDataRefresh } from "../../hooks/useAppaDataChanged";

type FilterValue = "todas" | "tasks" | "focus" | "projects" | "calendar" | "system" | "jobs";

export function ActivityPage() {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [filter, setFilter] = useState<FilterValue>("todas");
  const toast = useToast();

  useEffect(() => {
    void load();
  }, []);

  useAppaDataRefresh(["tasks", "projects", "calendar", "focus", "inbox"], load);

  async function load() {
    try {
      const [activity, taskItems] = await Promise.all([activityApi.list(true), taskApi.list()]);
      setEvents(activity);
      setTasks(taskItems);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo cargar actividad.", "error");
    }
  }

  async function markRead(id: string) {
    try {
      await activityApi.markRead(id, true);
      setEvents((current) => current.map((event) => (event.id === id ? { ...event, read: true } : event)));
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo marcar el evento.", "error");
    }
  }

  async function markAll() {
    try {
      await activityApi.markAllRead();
      setEvents((current) => current.map((event) => ({ ...event, read: true })));
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo marcar toda la actividad.", "error");
    }
  }

  const dueReminders = useMemo(() => {
    const now = Date.now();
    return tasks.filter((task) => !task.completed && task.reminderAt && new Date(task.reminderAt).getTime() <= now);
  }, [tasks]);

  const filtered = events.filter((event) => filter === "todas" || event.category === filter);
  const unread = events.filter((event) => !event.read).length + dueReminders.length;

  return (
    <>
      <PageHeader
        eyebrow="Centro de actividad"
        title="Actividad y recordatorios"
        description="Registro local de acciones, recordatorios vencidos y eventos importantes generados por Appa."
        actions={
          <>
            <Button variant="secondary" onClick={load}><RefreshCcw size={16} /> Actualizar</Button>
            <Button variant="primary" onClick={markAll}><Check size={16} /> Marcar todo leido</Button>
          </>
        }
      />

      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={unread ? "gold" : "muted"}>{unread} pendientes</Badge>
          <label className="ml-auto flex items-center gap-2 text-sm text-appa-muted"><Filter size={15} /> Filtro<Select value={filter} onChange={(event) => setFilter(event.target.value as FilterValue)}><option value="todas">todas</option><option value="tasks">tareas</option><option value="focus">focus</option><option value="projects">proyectos</option><option value="calendar">agenda</option><option value="system">sistema</option><option value="jobs">empleos</option></Select></label>
        </div>
      </Card>

      {dueReminders.length ? (
        <section className="mb-4 grid gap-2">
          {dueReminders.map((task) => (
            <Card key={task.id} className="border-appa-gold/25 p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <Badge tone="gold"><Bell size={13} /> Recordatorio vencido</Badge>
                  <h2 className="mt-2 text-sm font-semibold text-appa-soft">{task.title}</h2>
                  <p className="text-xs text-appa-muted">{new Date(task.reminderAt!).toLocaleString("es-EC")}</p>
                </div>
                <Button variant="secondary" onClick={() => window.dispatchEvent(new CustomEvent("appa-route", { detail: "tasks" }))}>Abrir tarea</Button>
              </div>
            </Card>
          ))}
        </section>
      ) : null}

      {filtered.length ? (
        <section className="grid gap-2">
          {filtered.map((event) => (
            <Card key={event.id} className={`p-3 ${event.read ? "opacity-65" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={event.severity === "error" ? "red" : event.severity === "success" ? "green" : "blue"}>{event.category}</Badge>
                    <span className="text-xs text-appa-muted">{new Date(event.createdAt).toLocaleString("es-EC")}</span>
                  </div>
                  <h2 className="mt-2 text-sm font-semibold text-appa-soft">{event.title}</h2>
                  {event.message ? <p className="mt-1 text-sm text-appa-muted">{event.message}</p> : null}
                </div>
                {!event.read ? <Button variant="secondary" onClick={() => markRead(event.id)}><Check size={15} /> Leido</Button> : null}
              </div>
            </Card>
          ))}
        </section>
      ) : (
        <EmptyState icon={<Bell size={24} />} title="Sin actividad para este filtro" description="Appa registrara tareas, Focus, proyectos, agenda y alertas locales aqui." />
      )}
    </>
  );
}
