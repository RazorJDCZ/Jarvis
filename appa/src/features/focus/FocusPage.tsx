import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Pause, Play, Square, Target } from "lucide-react";
import { Badge, Button, Card, EmptyState, PageHeader, Select, SectionHeader } from "../../components/ui";
import { taskApi } from "../../services/appa";
import { formatFocusTime, useFocusSession } from "../../hooks/useFocusSession";
import type { Task } from "../../types/appa";
import { validDate } from "../../utils/format";
import { useAppaDataRefresh } from "../../hooks/useAppaDataChanged";

export function FocusPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [minutes, setMinutes] = useState(25);
  const { sessions, active, remaining, todayCompleted, mutating, error, start, pause, resume, stop, complete } = useFocusSession();

  useEffect(() => {
    void loadTasks();
  }, []);

  useAppaDataRefresh(["tasks"], loadTasks);

  async function loadTasks() {
    try {
      const items = await taskApi.list();
      setTasks(items.filter((task) => !task.completed));
    } catch {
      // The Focus controls remain available without an attached task.
    }
  }

  const selectedTask = tasks.find((task) => task.id === selectedId) ?? null;
  const todaySessions = useMemo(() => {
    const today = new Date().toDateString();
    return sessions.filter((session) => validDate(session.startedAt)?.toDateString() === today);
  }, [sessions]);

  return (
    <>
      <PageHeader
        eyebrow="Concentración"
        title="Focus Mode"
        description="Sesiones sobrias de concentración conectadas a tus tareas y guardadas localmente."
      />

      <section className="grid grid-cols-[1fr_420px] gap-4 max-[1050px]:grid-cols-1">
        <Card className="grid min-h-[460px] place-items-center p-6 text-center">
          <div className="grid place-items-center gap-5">
            <div className="grid h-16 w-16 place-items-center rounded-md border border-appa-gold/25 bg-appa-gold/10 text-appa-gold"><Target size={34} /></div>
            <div>
              <strong className="block text-7xl font-semibold leading-none text-appa-goldSoft">{formatFocusTime(remaining)}</strong>
              <p className="mt-3 text-sm text-appa-muted">{active ? active.taskTitle || "Sesión activa" : "Listo para iniciar"}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {!active ? (
                <Button variant="primary" disabled={mutating} onClick={() => start(selectedTask, minutes)}><Play size={17} /> {mutating ? "Iniciando…" : "Iniciar focus"}</Button>
              ) : active.status === "paused" ? (
                <Button variant="primary" disabled={mutating} onClick={resume}><Play size={17} /> Reanudar</Button>
              ) : (
                <Button variant="secondary" disabled={mutating} onClick={pause}><Pause size={17} /> Pausar</Button>
              )}
              {active ? <Button variant="secondary" disabled={mutating} onClick={() => complete()}><CheckCircle2 size={17} /> Completar</Button> : null}
              {active ? <Button variant="danger" disabled={mutating} onClick={stop}><Square size={17} /> Detener</Button> : null}
            </div>
            {error ? <p className="max-w-md text-sm text-appa-red" role="alert">{error}</p> : null}
          </div>
        </Card>

        <div className="grid gap-4">
          <Card className="p-4">
            <SectionHeader title="Sesión" description="Elige una tarea o inicia sin tarea activa." />
            <div className="grid gap-3">
              <label>Tarea activa<Select disabled={mutating} value={selectedId} onChange={(event) => setSelectedId(event.target.value)}><option value="">Sin tarea activa</option>{tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</Select></label>
              <label>Duración<Select disabled={mutating} value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}><option value={25}>25 minutos</option><option value={45}>45 minutos</option><option value={60}>60 minutos</option></Select></label>
              <Badge tone={todayCompleted ? "green" : "muted"}>{todayCompleted} sesión(es) completadas hoy</Badge>
            </div>
          </Card>

          <Card className="p-4">
            <SectionHeader title="Historial de hoy" description="Las sesiones se conservan en SQLite." />
            {todaySessions.length ? (
              <div className="grid gap-2">
                {todaySessions.slice(0, 8).map((session) => (
                  <div key={session.id} className="flex items-center justify-between gap-2 rounded-md border border-white/[0.07] bg-white/[0.035] px-3 py-2">
                    <span className="truncate text-sm text-appa-soft">{session.taskTitle || "Focus sin tarea"}</span>
                    <Badge tone={session.completed ? "green" : session.status === "stopped" ? "red" : "muted"}>{session.status}</Badge>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState icon={<Target size={24} />} title="Aún no hay sesiones hoy" description="Inicia una sesión de 25 minutos desde aquí o desde el dashboard." />
            )}
          </Card>
        </div>
      </section>
    </>
  );
}
