import { useEffect, useMemo, useState } from "react";
import type { ElementType } from "react";
import { Bot, CalendarDays, CheckSquare, Code2, Database, FileText, Inbox, LayoutDashboard, ListChecks, Plus, Search, Settings, Target, Trash2, WalletCards } from "lucide-react";
import { Button, Card, ConfirmDialog, Input, Modal, TextArea, useToast } from "../components/ui";
import { inboxApi, taskApi } from "../services/appa";
import type { InboxItem, RouteId } from "../types/appa";
import { useAppaDataRefresh } from "../hooks/useAppaDataChanged";

const routeCommands: Array<{ route: RouteId; label: string; detail: string; icon: ElementType }> = [
  { route: "dashboard", label: "Abrir Dashboard", detail: "Centro personal", icon: LayoutDashboard },
  { route: "activity", label: "Abrir Actividad", detail: "Eventos, recordatorios y alertas", icon: ListChecks },
  { route: "projects", label: "Abrir Proyectos", detail: "Objetivos personales ligeros", icon: Database },
  { route: "calendar", label: "Abrir Agenda", detail: "Hoy, semana y proximos dias", icon: CalendarDays },
  { route: "finance", label: "Abrir Finanzas", detail: "Presupuesto, gastos y proyección", icon: WalletCards },
  { route: "search", label: "Buscar en Appa", detail: "Tareas, proyectos, agenda, AI, empleos y documentos", icon: Search },
  { route: "documents", label: "Abrir Documentos", detail: "Textos locales indexados", icon: FileText },
  { route: "tasks", label: "Abrir Tareas", detail: "Crear y ordenar pendientes", icon: CheckSquare },
  { route: "focus", label: "Iniciar Focus", detail: "Sesiones de concentracion", icon: Target },
  { route: "ai", label: "Preguntar a Appa AI", detail: "Chat local con Ollama", icon: Bot },
  { route: "python", label: "Abrir Python Runner", detail: "Ejercicios y scripts locales", icon: Code2 },
  { route: "settings", label: "Abrir Ajustes", detail: "Preferencias y diagnostico", icon: Settings }
];

export function CommandCenter({ onRoute }: { onRoute: (route: RouteId) => void }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [capture, setCapture] = useState("");
  const [items, setItems] = useState<InboxItem[]>([]);
  const [itemBusy, setItemBusy] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<InboxItem | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const toast = useToast();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
      }
      if (!editing && event.ctrlKey && event.shiftKey && event.code === "Space") {
        event.preventDefault();
        setCaptureOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    const openCapture = () => setCaptureOpen(true);
    const openCommandCenter = () => setPaletteOpen(true);
    window.addEventListener("appa-open-capture", openCapture);
    window.addEventListener("appa-open-command", openCommandCenter);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("appa-open-capture", openCapture);
      window.removeEventListener("appa-open-command", openCommandCenter);
    };
  }, []);

  useEffect(() => {
    void loadInbox();
  }, []);

  useAppaDataRefresh(["inbox"], loadInbox);

  async function loadInbox() {
    try {
      setItems(await inboxApi.list(false));
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo cargar el Inbox.", "error");
    }
  }

  const visibleCommands = useMemo(() => {
    const term = query.toLowerCase().trim();
    if (!term) return routeCommands;
    return routeCommands.filter((command) => `${command.label} ${command.detail}`.toLowerCase().includes(term));
  }, [query]);

  async function saveCapture() {
    const text = capture.trim();
    if (!text) return;
    try {
      const item = await inboxApi.create(text);
      setItems((current) => [item, ...current]);
      setCapture("");
      setCaptureOpen(false);
      toast.push("Captura enviada al Inbox.", "success");
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo guardar la captura.", "error");
    }
  }

  async function createTask(item: InboxItem) {
    setItemBusy(item.id);
    try {
      const task = await taskApi.create({
        title: item.text.slice(0, 120),
        description: item.text.length > 120 ? item.text : null,
        dueDate: null,
        reminderAt: null,
        projectId: null,
        priority: "media",
        category: "personal"
      });
      await inboxApi.archive(item.id, true);
      setItems((current) => current.filter((candidate) => candidate.id !== item.id));
      toast.push(`Tarea creada: ${task.title}`, "success");
      onRoute("tasks");
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo convertir la captura en tarea.", "error");
    } finally {
      setItemBusy("");
    }
  }

  async function removeItem() {
    if (!deleteTarget) return;
    setItemBusy(deleteTarget.id);
    setDeleteError("");
    try {
      await inboxApi.remove(deleteTarget.id);
      setItems((current) => current.filter((item) => item.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.push("Captura eliminada.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo eliminar la captura.";
      setDeleteError(message);
      toast.push(message, "error");
    } finally {
      setItemBusy("");
    }
  }

  function runRoute(route: RouteId) {
    onRoute(route);
    setPaletteOpen(false);
  }

  const activeItems = items.filter((item) => !item.archived).slice(0, 6);

  return (
    <>
      <Modal open={paletteOpen} title="Command Palette" onClose={() => setPaletteOpen(false)}>
        <div className="grid gap-3">
          <label className="relative">
            <Search className="absolute left-3 top-2.5 text-appa-muted" size={16} />
            <Input className="pl-9" autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar comando o modulo" />
          </label>
          <div className="grid gap-2">
            <button type="button" className="focus-outline flex items-center gap-3 rounded-md border border-appa-gold/25 bg-appa-gold/10 p-3 text-left" onClick={() => { setPaletteOpen(false); setCaptureOpen(true); }}>
              <span className="grid h-9 w-9 place-items-center rounded-md bg-appa-gold text-black"><Plus size={17} /></span>
              <span><strong className="block text-sm text-appa-soft">Quick Capture</strong><span className="text-xs text-appa-muted">Ctrl + Shift + Space</span></span>
            </button>
            {visibleCommands.map((command) => {
              const Icon = command.icon;
              return (
                <button key={command.route} type="button" className="focus-outline flex items-center gap-3 rounded-md border border-white/10 bg-white/[0.035] p-3 text-left hover:border-appa-gold/25" onClick={() => runRoute(command.route)}>
                  <span className="grid h-9 w-9 place-items-center rounded-md bg-white/[0.06] text-appa-gold"><Icon size={17} /></span>
                  <span><strong className="block text-sm text-appa-soft">{command.label}</strong><span className="text-xs text-appa-muted">{command.detail}</span></span>
                </button>
              );
            })}
          </div>
          <Card className="p-3">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-appa-soft"><Inbox size={16} /> Inbox</div>
            {activeItems.length ? (
              <div className="grid gap-2">
                {activeItems.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-2 rounded-md border border-white/10 bg-white/[0.035] p-2">
                    <p className="line-clamp-2 text-sm text-appa-muted">{item.text}</p>
                    <div className="flex gap-1">
                      <Button variant="secondary" disabled={Boolean(itemBusy)} onClick={() => createTask(item)}><CheckSquare size={14} /> {itemBusy === item.id ? "Procesando…" : "Tarea"}</Button>
                      <Button variant="icon" disabled={Boolean(itemBusy)} onClick={() => { setPaletteOpen(false); setDeleteError(""); setDeleteTarget(item); }} aria-label={`Eliminar captura: ${item.text.slice(0, 60)}`}><Trash2 size={14} /></Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-appa-muted">Sin capturas pendientes.</p>
            )}
          </Card>
          <p className="text-xs text-appa-muted">Atajos: Ctrl+K abre comandos. Ctrl+Shift+Space captura desde cualquier modulo cuando no estas escribiendo.</p>
        </div>
      </Modal>

      <Modal open={captureOpen} title="Quick Capture" onClose={() => setCaptureOpen(false)}>
        <div className="grid gap-3">
          <TextArea autoFocus value={capture} onChange={(event) => setCapture(event.target.value)} placeholder="Captura una tarea, idea, enlace, recordatorio o texto para Appa AI." rows={7} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCaptureOpen(false)}>Cancelar</Button>
            <Button variant="primary" onClick={saveCapture}><Database size={15} /> Guardar en Inbox</Button>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Eliminar captura del Inbox"
        description={`Se eliminará “${deleteTarget?.text.slice(0, 120) ?? "esta captura"}”. Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar captura"
        busy={Boolean(deleteTarget && itemBusy === deleteTarget.id)}
        error={deleteError}
        onConfirm={removeItem}
        onClose={() => { setDeleteTarget(null); setDeleteError(""); }}
      />
    </>
  );
}
