import { useEffect, useState } from "react";
import { Mail, RefreshCw, ExternalLink, ListTodo, Clock, FilePenLine, Search, Send } from "lucide-react";
import { Badge, Button, Card, EmptyState, Input, PageHeader, Select, useToast } from "../../components/ui";
import { nativeInvoke } from "../../services/tauri/client";
import { shellApi } from "../../services/appa";

interface MailItem {
  id: string; version: string; subject: string; sender: string; email: string; provider: string;
  received: string; url: string; summary: string; summary_kind: string;
  priority: string; reason: string; deadline: string; state: string;
  snoozed_until: number; task_id: string; draft: string;
  sent_version: string; sent_at: number;
}
interface MailStatus {
  accounts: Array<{ id: string; email: string; synced: number; error: string; can_reply: boolean }>;
  syncing: boolean; coverage: string;
}
const states: Record<string, string> = {
  review: "Por revisar", reply: "Por responder", waiting: "Esperando respuesta", resolved: "Resuelto"
};
const request = <T,>(operation: string, id?: string, payload?: unknown) =>
  nativeInvoke<T>("mail_request", { operation, id: id ?? null, payload: payload ?? null });

export function MailPage() {
  const [items, setItems] = useState<MailItem[]>([]);
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("pending");
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState("");
  const [confirmTask, setConfirmTask] = useState<MailItem | null>(null);
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [searchItems, setSearchItems] = useState<MailItem[] | null>(null);
  const [replyApproval, setReplyApproval] = useState<{
    item: MailItem; body: string; authorization?: string; recipient?: string; expiresAt?: number;
  } | null>(null);
  const toast = useToast();

  async function load() {
    try {
      const [data, health] = await Promise.all([
        request<{ items: MailItem[] }>("list"), request<MailStatus>("status")
      ]);
      setItems(data.items); setStatus(health); setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }
  useEffect(() => {
    void load();
    const interval = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(interval);
  }, []);

  async function run(key: string, action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(key);
    try { await action(); await load(); }
    catch (failure) { toast.push(failure instanceof Error ? failure.message : String(failure), "error"); }
    finally { setBusy(""); }
  }
  const sourceItems = searchItems ?? items;
  const visible = sourceItems.filter((item) => (!account || item.email === account) && (
    filter === "all" || (filter === "snoozed" ? item.snoozed_until > Date.now() / 1000 :
      item.snoozed_until <= Date.now() / 1000 && (filter === "pending" ? item.state !== "resolved" : item.state === filter))
  ));

  return <div className="space-y-5">
    <PageHeader eyebrow="JARVIS + APPA" title="Correos Pendientes" description="Tus cuentas, sus solicitudes y el siguiente paso. Los resúmenes se preparan en tu PC." />
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => void run("connect", () => shellApi.openUrl("http://127.0.0.1:8765/mail"))} disabled={!!busy}>
        <Mail size={16} /> Conectar o administrar cuentas
      </Button>
      <Button onClick={() => void run("sync", async () => {
        await request("sync"); toast.push("Revisión solicitada a Jarvis.", "success");
      })} disabled={!!busy || !!status?.syncing}><RefreshCw size={16} /> {status?.syncing ? "Sincronizando…" : "Revisar ahora"}</Button>
    </div>
    {error && <p role="alert" className="rounded border border-red-400/30 p-3 text-red-300">{error}</p>}
    {status && <Card className="space-y-2 p-4">
      <p className="text-sm text-slate-400">{status.coverage}</p>
      {!status.accounts.length && <p>Conecta Gmail o Microsoft 365 para empezar. Jarvis solo enviará una respuesta de Gmail después de tu doble confirmación.</p>}
      {status.accounts.map((a) => <p className="text-sm" key={a.id}>
        <strong>{a.email}</strong> · {a.synced ? `Revisado: ${new Date(a.synced * 1000).toLocaleString()}` : "Primera revisión pendiente"}
        {a.error && <span className="text-amber-300"> · {a.error}</span>}
        {!a.can_reply && <span className="text-amber-300"> · Reconecta Gmail para autorizar respuestas</span>}
      </p>)}
    </Card>}
    <div className="flex flex-wrap gap-3">
      <form className="flex min-w-[320px] flex-1 gap-2" onSubmit={(event) => { event.preventDefault(); void run("search", async () => {
        if (!query.trim()) { setSearchItems(null); return; }
        const result = await request<{ items: MailItem[] }>("search", undefined, { query: query.trim(), limit: 50 });
        setSearchItems(result.items);
      }); }}>
        <Input aria-label="Buscar en correos" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por asunto, remitente o contenido" />
        <Button disabled={!!busy}><Search size={15} /> Buscar</Button>
        {searchItems && <Button type="button" disabled={!!busy} onClick={() => { setQuery(""); setSearchItems(null); }}>Limpiar</Button>}
      </form>
      <Select aria-label="Estado de correos" value={filter} onChange={(e) => setFilter(e.target.value)}>
        <option value="pending">Pendientes</option>
        {Object.entries(states).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        <option value="snoozed">Pospuestos</option><option value="all">Todos</option>
      </Select>
      <Select aria-label="Cuenta de correo" value={account} onChange={(e) => setAccount(e.target.value)}>
        <option value="">Todas las cuentas</option>
        {status?.accounts.map((a) => <option key={a.id} value={a.email}>{a.email}</option>)}
      </Select>
      <span className="self-center text-sm text-slate-400">{visible.length} conversaciones</span>
    </div>
    {!visible.length && !error && <EmptyState icon={<Mail size={24} />} title="No hay correos en esta vista" description="Los correos nuevos aparecerán después de conectar tus cuentas y completar la revisión." />}
    {visible.map((item) => <Card key={item.id} className="space-y-3 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{item.subject || "Sin asunto"}</h2>
        <Badge tone={item.priority === "high" ? "red" : "muted"}>{item.priority === "high" ? "Prioridad sugerida: alta" : states[item.state]}</Badge>
        {item.summary_kind !== "ai" && <Badge tone="gold">Extracto · resumen pendiente o no disponible</Badge>}
      </div>
      <p className="break-words text-sm text-slate-400">{item.sender} · {item.email} · {new Date(item.received).toLocaleString()}</p>
      <p className="whitespace-pre-wrap break-words">{item.summary || "Mensaje sin texto disponible. Abre el original para revisar los adjuntos."}</p>
      {item.reason && <p className="text-sm text-amber-200">Motivo citado: “{item.reason}”</p>}
      {item.deadline && <p className="text-sm">Fecha mencionada en el correo: “{item.deadline}”</p>}
      {item.deadline && <Button onClick={() => window.dispatchEvent(new CustomEvent("appa-route", { detail: "today" }))}>Revisar fecha y agregar al calendario</Button>}
      {item.snoozed_until > Date.now() / 1000 && <p className="text-sm text-slate-400">Pospuesto hasta {new Date(item.snoozed_until * 1000).toLocaleString()}</p>}
      {!!item.sent_at && <p className="text-sm text-emerald-300">Última respuesta enviada con autorización el {new Date(item.sent_at * 1000).toLocaleString()}.</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!!busy} onClick={() => void run(item.id, () => shellApi.openUrl(item.url))}><ExternalLink size={15} /> Abrir original</Button>
        <Button disabled={!!busy || !!item.task_id} onClick={() => setConfirmTask(item)}><ListTodo size={15} /> {item.task_id ? "Tarea vinculada" : "Crear tarea"}</Button>
        <Button disabled={!!busy} onClick={() => void run(item.id, () => request("update", item.id, { state: item.state, version: item.version, snooze_hours: item.snoozed_until > Date.now() / 1000 ? 0 : 24 }))}><Clock size={15} /> {item.snoozed_until > Date.now() / 1000 ? "Quitar posposición" : "Posponer 24 h"}</Button>
        <Button disabled={!!busy} onClick={() => void run(item.id, () => request("draft", item.id))}><FilePenLine size={15} /> Preparar borrador</Button>
        <Select aria-label={`Estado: ${item.subject}`} value={item.state} disabled={!!busy}
          onChange={(e) => void run(item.id, () => request("update", item.id, { state: e.target.value, version: item.version }))}>
          {Object.entries(states).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Select>
      </div>
      {item.draft && <div className="space-y-2 border-t border-slate-700 pt-3">
        <p className="text-sm text-amber-200">Borrador para revisar. No se ha enviado.</p>
        <textarea aria-label={`Borrador: ${item.subject}`} className="min-h-36 w-full rounded bg-black/20 p-3"
          maxLength={3000} value={draftEdits[item.id] ?? item.draft} onChange={(e) => setDraftEdits((all) => ({ ...all, [item.id]: e.target.value }))} />
        <Button disabled={!!busy} onClick={() => void run(item.id, async () => {
          await request("update", item.id, { state: item.state, version: item.version, draft: draftEdits[item.id] ?? item.draft });
          setDraftEdits((all) => { const next = { ...all }; delete next[item.id]; return next; });
          toast.push("Borrador guardado localmente.", "success");
        })}>Guardar borrador</Button>
        <Button disabled={!!busy} onClick={() => void run(item.id, async () => { await navigator.clipboard.writeText(draftEdits[item.id] ?? item.draft); toast.push("Borrador copiado.", "success"); })}>Copiar borrador</Button>
        <Button disabled={!!busy || !status?.accounts.find((accountItem) => accountItem.email === item.email)?.can_reply || item.sent_version === item.version}
          onClick={() => setReplyApproval({ item, body: draftEdits[item.id] ?? item.draft })}>
          <Send size={15} /> {item.sent_version === item.version ? "Respuesta enviada" : "Revisar y autorizar envío"}
        </Button>
      </div>}
    </Card>)}
    {confirmTask && <div role="dialog" aria-modal="true" aria-label="Crear tarea desde correo" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6">
      <Card className="max-w-lg space-y-4 p-6">
        <h2 className="text-lg font-semibold">Crear tarea en Appa</h2>
        <p>Revisar correo: {confirmTask.subject}</p>
        <p className="text-sm text-slate-400">Se guardará el resumen y el enlace al original. Puedes añadir una fecha desde Tareas.</p>
        <Button disabled={!!busy} onClick={() => void run(confirmTask.id, async () => { await request("task", confirmTask.id); setConfirmTask(null); toast.push("Tarea creada en Appa.", "success"); })}>Crear tarea</Button>
        <Button disabled={!!busy} onClick={() => setConfirmTask(null)}>Cancelar</Button>
      </Card>
    </div>}
    {replyApproval && <div role="dialog" aria-modal="true" aria-label="Autorizar respuesta de correo" className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6">
      <Card className="max-h-[90vh] max-w-2xl space-y-4 overflow-auto p-6">
        <h2 className="text-lg font-semibold">{replyApproval.authorization ? "Confirmación final de envío" : "Autorizar esta respuesta"}</h2>
        <p><strong>{replyApproval.item.subject}</strong></p>
        <p className="text-sm text-slate-400">Cuenta: {replyApproval.item.email}{replyApproval.recipient ? ` · Destinatario verificado: ${replyApproval.recipient}` : ""}</p>
        <pre className="whitespace-pre-wrap rounded border border-slate-700 bg-black/20 p-4 text-sm">{replyApproval.body}</pre>
        <p className="text-sm text-amber-200">La autorización está ligada a este correo, esta versión y este texto exacto. Cualquier cambio obliga a confirmar de nuevo.</p>
        {!replyApproval.authorization ? <Button disabled={!!busy} onClick={() => void run(replyApproval.item.id, async () => {
          const grant = await request<{ authorization: string; recipient: string; expires_at: number }>("reply_authorize", replyApproval.item.id, { body: replyApproval.body, version: replyApproval.item.version });
          setReplyApproval({ ...replyApproval, authorization: grant.authorization, recipient: grant.recipient, expiresAt: grant.expires_at });
          toast.push("Respuesta autorizada durante dos minutos. Falta confirmar el envío.", "success");
        })}>Autorizar texto y destinatario</Button> : <Button variant="primary" disabled={!!busy} onClick={() => void run(replyApproval.item.id, async () => {
          await request("reply_send", replyApproval.item.id, { authorization: replyApproval.authorization, body: replyApproval.body });
          setReplyApproval(null); setSearchItems(null); toast.push("Respuesta enviada por Gmail.", "success");
        })}><Send size={15} /> Enviar ahora</Button>}
        <Button disabled={!!busy} onClick={() => setReplyApproval(null)}>Cancelar</Button>
      </Card>
    </div>}
  </div>;
}
