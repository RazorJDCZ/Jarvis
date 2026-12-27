import { useEffect, useState } from "react";
import { Badge, Button, Drawer } from "../../components/ui";
import { nativeInvoke } from "../../services/tauri/client";
import { shellApi } from "../../services/appa";
import { useAppaDataRefresh } from "../../hooks/useAppaDataChanged";

export type RecordTarget = { kind: "tasks" | "projects" | "calendar"; id: string };
type RecordData = {
  title?: string; name?: string; description?: string; dueDate?: string;
  targetDate?: string; startAt?: string; endAt?: string; priority?: string;
  status?: string; completed?: boolean;
};
const headings = { tasks: "Tarea de Appa", projects: "Proyecto de Appa", calendar: "Evento de Appa" };

export function JarvisRecord({ target, close }: { target: RecordTarget | null; close: () => void }) {
  const [record, setRecord] = useState<RecordData>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useAppaDataRefresh(target ? [target.kind] : [], () => setVersion((n) => n + 1));
  useEffect(() => {
    setRecord(undefined);
    setError("");
    if (!target) return;
    let active = true;
    nativeInvoke<RecordData>("jarvis_record", { kind: target.kind, id: target.id })
      .then((value) => { if (active) setRecord(value); })
      .catch((failure) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, [target, version]);
  const [notes, origin] = (record?.description || "").split("\n\nCorreo original: ", 2);
  const source = origin && /^https:\/\/(mail\.google\.com|outlook\.(office\.com|office365\.com|live\.com))\//i.test(origin) ? origin : "";
  return <Drawer open={Boolean(target)} title={target ? headings[target.kind] : "Ficha de Appa"} onClose={close}>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {!error && !record && <p role="status" className="text-appa-muted">Cargando ficha…</p>}
    {record && <div className="space-y-4">
      <h3 className="break-words text-lg font-semibold">{record.title || record.name}</h3>
      <div className="flex flex-wrap gap-2">
        {(record.dueDate || record.targetDate) && <Badge>{record.dueDate || record.targetDate}</Badge>}
        {record.priority && <Badge tone="blue">Prioridad {record.priority}</Badge>}
        {record.status && <Badge tone="muted">{({ active: "Activo", archived: "Archivado", completed: "Completado" } as Record<string, string>)[record.status] || record.status}</Badge>}
        {record.completed !== undefined && <Badge tone="muted">{record.completed ? "Completado" : "Pendiente"}</Badge>}
      </div>
      {record.startAt && <p className="text-sm text-appa-muted">{new Date(record.startAt).toLocaleString("es-EC")}{record.endAt && " – " + new Date(record.endAt).toLocaleString("es-EC")}</p>}
      <p className="whitespace-pre-wrap break-words rounded border border-appa-blue/20 bg-appa-blue/5 p-3 text-sm">{notes || "Sin descripción."}</p>
      {source && <Button onClick={() => void shellApi.openUrl(source).catch((failure) => setError(String(failure)))}>Abrir correo original</Button>}
    </div>}
  </Drawer>;
}
