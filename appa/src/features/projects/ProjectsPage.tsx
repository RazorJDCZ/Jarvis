import { useEffect, useMemo, useState } from "react";
import { Archive, CheckCircle2, FolderKanban, Plus, Save, Trash2 } from "lucide-react";
import { projectsApi, shellApi, taskApi } from "../../services/appa";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, PageHeader, Select, TextArea, useToast } from "../../components/ui";
import type { Project, ProjectInput, Task } from "../../types/appa";
import { isoDateOrNull, shortDate, validDate } from "../../utils/format";
import { useAppaDataRefresh } from "../../hooks/useAppaDataChanged";

const empty: ProjectInput = { name: "", description: "", status: "active", targetDate: "" };

export function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [input, setInput] = useState<ProjectInput>(empty);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyProjectId, setBusyProjectId] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const toast = useToast();

  useEffect(() => {
    void load();
  }, []);

  useAppaDataRefresh(["projects", "tasks"], load);

  async function load() {
    const [projectResult, taskResult] = await Promise.allSettled([projectsApi.list(), taskApi.list()]);
    if (projectResult.status === "fulfilled") setProjects(projectResult.value);
    if (taskResult.status === "fulfilled") setTasks(taskResult.value);
    if (projectResult.status === "rejected" || taskResult.status === "rejected") {
      toast.push("No se pudieron actualizar todos los datos del proyecto.", "error");
    }
  }

  async function save() {
    if (!input.name.trim()) {
      setFormError("Escribe un nombre para el proyecto.");
      return;
    }
    const targetDate = isoDateOrNull(input.targetDate);
    if (input.targetDate && !targetDate) {
      setFormError("La fecha objetivo no es válida.");
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const saved = await projectsApi.save(editingId, { ...input, targetDate });
      setProjects((current) => [saved, ...current.filter((project) => project.id !== saved.id)]);
      setInput(empty);
      setEditingId(null);
      toast.push("Proyecto guardado.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo guardar el proyecto.";
      setFormError(message);
      toast.push(message, "error");
    } finally {
      setSaving(false);
    }
  }

  function edit(project: Project) {
    setEditingId(project.id);
    setInput({
      name: project.name,
      description: project.description ?? "",
      status: project.status,
      targetDate: validDate(project.targetDate) && project.targetDate ? project.targetDate.slice(0, 10) : ""
    });
  }

  async function archive(project: Project) {
    if (busyProjectId) return;
    setBusyProjectId(project.id);
    try {
      const saved = await projectsApi.save(project.id, { ...project, status: project.status === "archived" ? "active" : "archived" });
      setProjects((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo cambiar el estado del proyecto.", "error");
    } finally {
      setBusyProjectId("");
    }
  }

  async function removeConfirmed() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await projectsApi.remove(deleteTarget.id);
      setProjects((current) => current.filter((project) => project.id !== deleteTarget.id));
      toast.push("Proyecto eliminado.", "success");
      setDeleteTarget(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo eliminar el proyecto.";
      setDeleteError(message);
      toast.push(message, "error");
    } finally {
      setDeleteBusy(false);
    }
  }

  const stats = useMemo(() => new Map(projects.map((project) => {
    const related = tasks.filter((task) => task.projectId === project.id);
    const done = related.filter((task) => task.completed).length;
    return [project.id, { total: related.length, done, progress: related.length ? Math.round((done / related.length) * 100) : 0 }];
  })), [projects, tasks]);

  return (
    <>
      <PageHeader eyebrow="Productividad" title="Proyectos y objetivos" description="Proyectos personales ligeros conectados a tareas y fechas objetivo." />

      <section className="grid grid-cols-[360px_1fr] gap-4 max-[980px]:grid-cols-1">
        <Card className="h-fit p-4">
          <h2 className="mb-3 text-sm font-semibold text-appa-soft">{editingId ? "Editar proyecto" : "Nuevo proyecto"}</h2>
          <div className="grid gap-3">
            <label>Nombre<Input value={input.name} onChange={(event) => setInput({ ...input, name: event.target.value })} placeholder="Portafolio, universidad, salud..." /></label>
            <label>Descripcion<TextArea value={input.description ?? ""} onChange={(event) => setInput({ ...input, description: event.target.value })} /></label>
            <div className="grid grid-cols-2 gap-3">
              <label>Estado<Select value={input.status} onChange={(event) => setInput({ ...input, status: event.target.value as Project["status"] })}><option value="active">activo</option><option value="paused">pausado</option><option value="completed">completado</option><option value="archived">archivado</option></Select></label>
              <label>Fecha objetivo<Input type="date" value={input.targetDate ?? ""} onChange={(event) => setInput({ ...input, targetDate: event.target.value })} /></label>
            </div>
            {formError ? <p className="text-sm text-appa-red" role="alert">{formError}</p> : null}
            <Button variant="primary" onClick={save} disabled={saving}><Save size={16} /> {saving ? "Guardando…" : "Guardar proyecto"}</Button>
          </div>
        </Card>

        {projects.length ? (
          <section className="grid grid-cols-2 gap-3 max-[900px]:grid-cols-1">
            {projects.map((project) => {
              const stat = stats.get(project.id) ?? { total: 0, done: 0, progress: 0 };
              return (
                <Card key={project.id} hover className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <Badge tone={project.status === "completed" ? "green" : project.status === "archived" ? "muted" : "gold"}>{project.status}</Badge>
                      <h2 className="mt-3 text-base font-semibold text-appa-soft">{project.name}</h2>
                      {project.description ? <p className="mt-1 text-sm text-appa-muted">{project.description}</p> : null}
                    </div>
                    <FolderKanban className="text-appa-gold" size={22} />
                  </div>
                  <div className="mt-4">
                    <div className="mb-1 flex justify-between text-xs text-appa-muted"><span>{stat.done}/{stat.total} tareas</span><span>{stat.progress}%</span></div>
                    <div className="h-2 rounded-full bg-white/[0.06]"><div className="h-full rounded-full bg-appa-gold" style={{ width: `${stat.progress}%` }} /></div>
                  </div>
                  {project.targetDate ? <p className="mt-3 text-xs text-appa-muted">Meta: {shortDate(project.targetDate)}</p> : null}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => void shellApi.openUrl(
                      "http://127.0.0.1:8765/organizer?radar=" + encodeURIComponent(project.id),
                    ).catch((error: unknown) => toast.push(String(error), "error"))}>Ver radar</Button>
                    <Button variant="secondary" onClick={() => edit(project)}>Editar</Button>
                    <Button variant="secondary" disabled={Boolean(busyProjectId)} onClick={() => archive(project)}>{project.status === "archived" ? <CheckCircle2 size={15} /> : <Archive size={15} />} {busyProjectId === project.id ? "Guardando…" : project.status === "archived" ? "Reactivar" : "Archivar"}</Button>
                    <Button variant="icon" className="text-appa-red" onClick={() => { setDeleteTarget(project); setDeleteError(""); }} aria-label={`Eliminar ${project.name}`}><Trash2 size={15} /></Button>
                  </div>
                </Card>
              );
            })}
          </section>
        ) : (
          <EmptyState icon={<Plus size={24} />} title="Aun no hay proyectos" description="Crea proyectos ligeros para agrupar tareas, fechas y sesiones Focus." />
        )}
      </section>
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Eliminar proyecto"
        description={`Se eliminará “${deleteTarget?.name ?? "este proyecto"}”. Las tareas relacionadas conservarán sus datos, pero perderán esta agrupación.`}
        confirmLabel="Eliminar proyecto"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={removeConfirmed}
        onClose={() => { setDeleteTarget(null); setDeleteError(""); }}
      />
    </>
  );
}
