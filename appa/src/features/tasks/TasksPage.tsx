import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, PageHeader, Select, SectionHeader, TextArea, useToast } from "../../components/ui";
import { projectsApi, taskApi } from "../../services/appa";
import type { Priority, Project, Task, TaskCategory, TaskInput } from "../../types/appa";
import { isoDateOrNull, shortDate, validDate } from "../../utils/format";
import { useAppaDataRefresh } from "../../hooks/useAppaDataChanged";

const emptyInput: TaskInput = { title: "", description: "", dueDate: "", reminderAt: "", projectId: "", priority: "media", category: "personal" };
const categories: TaskCategory[] = ["universidad", "personal", "trabajo", "finanzas", "salud", "otros"];
const priorities: Priority[] = ["baja", "media", "alta"];
type Filter = "todas" | "hoy" | "vencidas" | "proximas" | "completadas";

export function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [input, setInput] = useState<TaskInput>(emptyInput);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("todas");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const toast = useToast();

  useEffect(() => {
    void load();
  }, []);

  useAppaDataRefresh(["tasks", "projects"], load);

  async function load() {
    const [taskResult, projectResult] = await Promise.allSettled([taskApi.list(), projectsApi.list()]);
    if (taskResult.status === "fulfilled") setTasks(taskResult.value);
    else toast.push("No se pudieron cargar tareas.", "error");
    if (projectResult.status === "fulfilled") setProjects(projectResult.value);
  }

  async function saveTask() {
    if (!input.title.trim()) {
      setFormError("Escribe un título para la tarea.");
      return;
    }
    const dueDate = isoDateOrNull(input.dueDate);
    const reminderAt = isoDateOrNull(input.reminderAt);
    if (input.dueDate && !dueDate) {
      setFormError("La fecha límite no es válida.");
      return;
    }
    if (input.reminderAt && !reminderAt) {
      setFormError("La fecha del recordatorio no es válida.");
      return;
    }
    const payload = {
      ...input,
      projectId: input.projectId || null,
      dueDate,
      reminderAt
    };
    setSaving(true);
    setFormError("");
    try {
      if (editingId) {
        const updated = await taskApi.update(editingId, payload);
        setTasks((current) => current.map((task) => (task.id === updated.id ? updated : task)));
        toast.push("Tarea actualizada.", "success");
      } else {
        const created = await taskApi.create(payload);
        setTasks((current) => [created, ...current]);
        toast.push("Tarea creada.", "success");
      }
      setInput(emptyInput);
      setEditingId(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo guardar la tarea.";
      setFormError(message);
      toast.push(message, "error");
    } finally {
      setSaving(false);
    }
  }

  function edit(task: Task) {
    setEditingId(task.id);
    setInput({
      title: task.title,
      description: task.description ?? "",
      dueDate: validDate(task.dueDate) && task.dueDate ? task.dueDate.slice(0, 10) : "",
      reminderAt: validDate(task.reminderAt) && task.reminderAt ? task.reminderAt.slice(0, 16) : "",
      projectId: task.projectId ?? "",
      priority: task.priority,
      category: task.category
    });
  }

  async function toggle(task: Task) {
    if (busyTaskId) return;
    setBusyTaskId(task.id);
    try {
      const updated = await taskApi.toggle(task.id, !task.completed);
      setTasks((current) => current.map((item) => (item.id === task.id ? updated : item)));
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo actualizar la tarea.", "error");
    } finally {
      setBusyTaskId("");
    }
  }

  async function removeConfirmed() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await taskApi.remove(deleteTarget.id);
      setTasks((current) => current.filter((task) => task.id !== deleteTarget.id));
      toast.push("Tarea eliminada.", "success");
      setDeleteTarget(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo eliminar la tarea.";
      setDeleteError(message);
      toast.push(message, "error");
    } finally {
      setDeleteBusy(false);
    }
  }

  const projectName = (id?: string | null) => projects.find((project) => project.id === id)?.name ?? "Proyecto";

  const filtered = useMemo(() => {
    const today = new Date().toDateString();
    return tasks.filter((task) => {
      const due = validDate(task.dueDate);
      if (filter === "completadas") return task.completed;
      if (filter === "hoy") return !task.completed && due?.toDateString() === today;
      if (filter === "vencidas") return !task.completed && Boolean(due && due.getTime() < Date.now() && due.toDateString() !== today);
      if (filter === "proximas") return !task.completed && Boolean(due && due.getTime() >= Date.now());
      return true;
    });
  }, [tasks, filter]);

  return (
    <>
      <PageHeader
        eyebrow="Productividad"
        title="Tareas y recordatorios"
        description="Organiza compromisos con prioridad, categoria, fecha limite, proyecto y recordatorios guardados en SQLite."
      />

      <section className="grid grid-cols-[380px_1fr] gap-4 max-[980px]:grid-cols-1">
        <Card className="h-fit p-4">
          <SectionHeader title={editingId ? "Editar tarea" : "Nueva tarea"} description="Mantén la captura rápida y clara." />
          <div className="grid gap-3">
            <label>Titulo<Input value={input.title} onChange={(event) => setInput({ ...input, title: event.target.value })} placeholder="Estudiar SQL" /></label>
            <label>Detalle<TextArea value={input.description ?? ""} onChange={(event) => setInput({ ...input, description: event.target.value })} placeholder="Contexto, pasos o materiales" /></label>
            <div className="grid grid-cols-2 gap-3">
              <label>Fecha limite<Input type="date" value={input.dueDate ?? ""} onChange={(event) => setInput({ ...input, dueDate: event.target.value })} /></label>
              <label>Recordatorio<Input type="datetime-local" value={input.reminderAt ?? ""} onChange={(event) => setInput({ ...input, reminderAt: event.target.value })} /></label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label>Prioridad<Select value={input.priority} onChange={(event) => setInput({ ...input, priority: event.target.value as Priority })}>{priorities.map((item) => <option key={item}>{item}</option>)}</Select></label>
              <label>Categoria<Select value={input.category} onChange={(event) => setInput({ ...input, category: event.target.value as TaskCategory })}>{categories.map((item) => <option key={item}>{item}</option>)}</Select></label>
            </div>
            <label>Proyecto<Select value={input.projectId ?? ""} onChange={(event) => setInput({ ...input, projectId: event.target.value || null })}><option value="">Sin proyecto</option>{projects.filter((project) => project.status !== "archived").map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</Select></label>
            {formError ? <p className="text-sm text-appa-red" role="alert">{formError}</p> : null}
            <Button variant="primary" onClick={saveTask} disabled={saving}>{editingId ? <Check size={16} /> : <Plus size={16} />} {saving ? "Guardando…" : editingId ? "Guardar cambios" : "Crear tarea"}</Button>
            {editingId ? <Button variant="ghost" onClick={() => { setEditingId(null); setInput(emptyInput); }}><X size={16} /> Cancelar</Button> : null}
          </div>
        </Card>

        <div className="grid gap-4">
          <Card className="p-3">
            <div className="flex flex-wrap items-center gap-2">
              {(["todas", "hoy", "vencidas", "proximas", "completadas"] as Filter[]).map((item) => (
                <Button key={item} variant={filter === item ? "primary" : "secondary"} onClick={() => setFilter(item)}>{item}</Button>
              ))}
            </div>
          </Card>

          {filtered.length ? (
            <div className="grid gap-2">
              {filtered.map((task) => (
                <Card key={task.id} hover className="p-3">
                  <div className="grid grid-cols-[auto_1fr_auto] items-start gap-3">
                    <button type="button" className="mt-1 grid h-6 w-6 place-items-center rounded border border-appa-gold/35 bg-appa-gold/10 text-appa-gold" disabled={Boolean(busyTaskId)} aria-label={task.completed ? `Reabrir ${task.title}` : `Completar ${task.title}`} onClick={() => toggle(task)}>
                      {task.completed ? <Check size={15} /> : null}
                    </button>
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-appa-soft">{task.title}</h2>
                      {task.description ? <p className="mt-1 text-sm leading-5 text-appa-muted">{task.description}</p> : null}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Badge tone={task.priority === "alta" ? "red" : task.priority === "baja" ? "green" : "gold"}>{task.priority}</Badge>
                        <Badge tone="muted">{task.category}</Badge>
                        {task.projectId ? <Badge tone="blue">{projectName(task.projectId)}</Badge> : null}
                        <span className="inline-flex items-center gap-1 text-xs text-appa-muted"><CalendarDays size={13} /> {shortDate(task.dueDate)}</span>
                        {task.reminderAt ? <Badge tone="blue">recordatorio {shortDate(task.reminderAt)}</Badge> : null}
                      </div>
                    </div>
                    <div className="flex gap-1">
                      <Button variant="icon" onClick={() => edit(task)} aria-label={`Editar ${task.title}`}><Pencil size={15} /></Button>
                      <Button variant="icon" className="text-appa-red" onClick={() => { setDeleteTarget(task); setDeleteError(""); }} aria-label={`Eliminar ${task.title}`}><Trash2 size={15} /></Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <EmptyState icon={<Check size={24} />} title="No hay tareas en esta vista" description="Cambia el filtro o crea una nueva tarea para planificar tu dia." />
          )}
        </div>
      </section>
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Eliminar tarea"
        description={`Se eliminará “${deleteTarget?.title ?? "esta tarea"}” de Appa. Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar tarea"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={removeConfirmed}
        onClose={() => { setDeleteTarget(null); setDeleteError(""); }}
      />
    </>
  );
}
