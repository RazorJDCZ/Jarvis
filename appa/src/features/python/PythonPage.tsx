import { useEffect, useState } from "react";
import { AlertTriangle, Code2, Copy, Play, Save, Trash2 } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, PageHeader, Select, TextArea, useToast } from "../../components/ui";
import { pythonApi } from "../../services/appa";
import type { PythonExecutionResult, PythonExercise, PythonInterpreter } from "../../types/appa";

const starter = `print("Hola desde Appa Python Runner")\nfor i in range(3):\n    print(i)`;

export function PythonPage() {
  const [exercises, setExercises] = useState<PythonExercise[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [title, setTitle] = useState("Nuevo ejercicio");
  const [code, setCode] = useState(starter);
  const [timeout, setTimeoutValue] = useState(6);
  const [interpreter, setInterpreter] = useState("python");
  const [interpreters, setInterpreters] = useState<PythonInterpreter[]>([]);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<PythonExecutionResult[]>([]);
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const toast = useToast();

  useEffect(() => {
    void load();
  }, []);

  async function load() {
    try {
      const [items, output, detected] = await Promise.all([pythonApi.exercises(), pythonApi.results(null), pythonApi.interpreters()]);
      setExercises(items);
      setResults(output);
      setInterpreters(detected);
      setInterpreter(detected.find((item) => item.available)?.command ?? "python");
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo cargar Python Runner.", "error");
    }
  }

  function select(id: string) {
    const item = exercises.find((exercise) => exercise.id === id);
    setSelectedId(id);
    if (item) {
      setTitle(item.title);
      setCode(item.code);
      pythonApi.results(item.id).then(setResults).catch(() => undefined);
    }
  }

  async function save() {
    setSaving(true);
    try {
      const exercise = await pythonApi.save(selectedId || null, title, code);
      setSelectedId(exercise.id);
      setExercises((current) => [exercise, ...current.filter((item) => item.id !== exercise.id)]);
      toast.push("Ejercicio guardado.", "success");
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo guardar el ejercicio.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function run() {
    setRunning(true);
    try {
      const result = await pythonApi.run(code, selectedId || null, timeout, interpreter);
      setResults((current) => [result, ...current]);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo ejecutar Python.", "error");
    } finally {
      setRunning(false);
    }
  }

  const last = results[0];

  async function duplicate() {
    if (!selectedId) return;
    setSaving(true);
    try {
      const exercise = await pythonApi.duplicate(selectedId);
      setExercises((current) => [exercise, ...current]);
      setSelectedId(exercise.id);
      setTitle(exercise.title);
      setCode(exercise.code);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo duplicar el ejercicio.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!selectedId) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await pythonApi.remove(selectedId);
      setExercises((current) => current.filter((item) => item.id !== selectedId));
      setSelectedId("");
      setTitle("Nuevo ejercicio");
      setCode(starter);
      setDeleteOpen(false);
      toast.push("Ejercicio eliminado.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo eliminar el ejercicio.";
      setDeleteError(message);
      toast.push(message, "error");
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Laboratorio"
        title="Python Runner"
        description="Ejecuta ejercicios o scripts locales bajo demanda. Appa captura salida, errores y corta la ejecución por timeout."
        actions={<Badge tone="red"><AlertTriangle size={13} /> Ejecuta código local</Badge>}
      />

      <section className="grid grid-cols-[1fr_380px] gap-4 max-[1080px]:grid-cols-1">
        <Card className="p-4">
          <div className="mb-3 grid grid-cols-[1fr_150px_170px_140px] gap-3 max-[900px]:grid-cols-1">
            <label>Título<Input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
            <label>Timeout<Select value={timeout} onChange={(event) => setTimeoutValue(Number(event.target.value))}><option value={3}>3 segundos</option><option value={6}>6 segundos</option><option value={10}>10 segundos</option><option value={20}>20 segundos</option></Select></label>
            <label>Interprete<Select value={interpreter} onChange={(event) => setInterpreter(event.target.value)}>{interpreters.map((item) => <option key={item.command} value={item.command} disabled={!item.available}>{item.command} - {item.version}</option>)}</Select></label>
            <label>Ejercicio<Select value={selectedId} onChange={(event) => select(event.target.value)}><option value="">Nuevo</option>{exercises.map((exercise) => <option key={exercise.id} value={exercise.id}>{exercise.title}</option>)}</Select></label>
          </div>
          <TextArea className="min-h-[360px] font-mono text-sm" value={code} onChange={(event) => setCode(event.target.value)} spellCheck={false} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" onClick={run} disabled={running}><Play size={16} /> {running ? "Ejecutando" : "Ejecutar"}</Button>
            <Button variant="secondary" onClick={save} disabled={saving}><Save size={16} /> {saving ? "Guardando…" : "Guardar ejercicio"}</Button>
            <Button variant="secondary" onClick={duplicate} disabled={!selectedId || saving}><Copy size={16} /> Duplicar</Button>
            <Button variant="danger" onClick={() => { setDeleteError(""); setDeleteOpen(true); }} disabled={!selectedId || saving}><Trash2 size={16} /> Eliminar</Button>
          </div>
        </Card>

        <div className="grid content-start gap-4">
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-appa-soft">Última ejecución</h2>
            {last ? (
              <div className="grid gap-3">
                <div className="flex flex-wrap gap-2">
                  <Badge tone={last.timedOut ? "red" : last.exitCode === 0 ? "green" : "gold"}>{last.timedOut ? "timeout" : `exit ${last.exitCode ?? "N/D"}`}</Badge>
                  <Badge tone="muted">{last.durationMs} ms</Badge>
                </div>
                <Output title="stdout" value={last.stdout} />
                <Output title="stderr" value={last.stderr} danger />
              </div>
            ) : (
              <EmptyState icon={<Code2 size={24} />} title="Sin ejecuciones" description="Ejecuta un script para ver stdout, stderr y duración." />
            )}
          </Card>

          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-appa-soft">Historial</h2>
            <div className="grid gap-2">
              {results.slice(0, 8).map((result) => (
                <div key={result.id} className="flex items-center justify-between gap-2 rounded-md border border-white/[0.07] bg-white/[0.035] px-3 py-2 text-sm">
                  <span className="text-appa-muted">{new Date(result.createdAt).toLocaleString("es-EC")}</span>
                  <Badge tone={result.timedOut ? "red" : result.exitCode === 0 ? "green" : "gold"}>{result.timedOut ? "timeout" : result.exitCode ?? "N/D"}</Badge>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </section>
      <ConfirmDialog
        open={deleteOpen}
        title="Eliminar ejercicio Python"
        description={`Se eliminará “${title}” y dejará de estar disponible en el editor. Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar ejercicio"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={remove}
        onClose={() => { setDeleteOpen(false); setDeleteError(""); }}
      />
    </>
  );
}

function Output({ title, value, danger }: { title: string; value: string; danger?: boolean }) {
  return (
    <div>
      <span className={`mb-1 block text-xs font-semibold ${danger ? "text-appa-red" : "text-appa-gold"}`}>{title}</span>
      <pre className="appa-scroll max-h-48 overflow-auto rounded-md border border-white/10 bg-black/30 p-3 whitespace-pre-wrap text-sm text-appa-soft">{value || "(sin salida)"}</pre>
    </div>
  );
}
