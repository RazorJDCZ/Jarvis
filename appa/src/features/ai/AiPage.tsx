import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, Copy, ListChecks, Send, Sparkles, Square, Trash2 } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, PageHeader, TextArea, useToast } from "../../components/ui";
import { aiApi, taskApi } from "../../services/appa";
import type { AiConversation, AiMessage } from "../../types/appa";

export function AiPage() {
  const [conversation, setConversation] = useState<AiConversation | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [input, setInput] = useState("");
  const [connection, setConnection] = useState<{ ok: boolean; online: boolean; message: string; models: string[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [detected, setDetected] = useState<string[]>([]);
  const [fileText, setFileText] = useState("");
  const [actionBusy, setActionBusy] = useState("");
  const [pageError, setPageError] = useState("");
  const [clearOpen, setClearOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const toast = useToast();

  useEffect(() => {
    void init();
  }, []);

  async function init() {
    try {
      const conversations = await aiApi.conversations().catch(() => []);
      const current = conversations[0] ?? await aiApi.createConversation("Conversación Appa AI");
      setConversation(current);
      setMessages(await aiApi.messages(current.id).catch(() => []));
      setConnection(await aiApi.test());
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo iniciar Appa AI.";
      setPageError(message);
      toast.push(message, "error");
    }
  }

  async function send() {
    if (!input.trim() || !conversation || loading) return;
    const text = input.trim();
    const user: AiMessage = { role: "user", content: text };
    setMessages((current) => [...current, user]);
    setInput("");
    setDetected(aiApi.detectTasks(text));
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let content = "";
    setMessages((current) => [...current, { role: "assistant", content: "" }]);
    try {
      await aiApi.saveMessage(conversation.id, "user", text);
      const response = await aiApi.chatStream([...messages, user], (delta) => {
        content += delta;
        setMessages((current) => current.map((message, index) => index === current.length - 1 ? { ...message, content } : message));
      }, controller.signal);
      content = response.content || content;
      await aiApi.saveMessage(conversation.id, "assistant", content);
    } catch (error) {
      if (!controller.signal.aborted) {
        try {
          const response = await aiApi.chat([...messages, user]);
          content = response.content;
          setMessages((current) => current.map((message, index) => index === current.length - 1 ? { ...message, content } : message));
          await aiApi.saveMessage(conversation.id, "assistant", content);
        } catch (fallbackError) {
          const message = fallbackError instanceof Error ? fallbackError.message : "No se pudo completar la respuesta local.";
          setPageError(message);
          toast.push(message, "error");
        }
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  }

  function stop() {
    abortRef.current?.abort();
    setLoading(false);
  }

  async function clear() {
    setActionBusy("clear");
    setPageError("");
    try {
      await aiApi.clearHistory();
      const next = await aiApi.createConversation("Conversación Appa AI");
      setConversation(next);
      setMessages([]);
      setDetected([]);
      setClearOpen(false);
      toast.push("Historial AI borrado.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo borrar el historial AI.";
      setPageError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  async function saveDetected() {
    setActionBusy("tasks");
    setPageError("");
    try {
      for (const title of detected) {
        await taskApi.create({ title, description: "Detectada desde Appa AI.", dueDate: null, reminderAt: null, projectId: null, priority: "media", category: "otros" });
      }
      toast.push("Tareas guardadas.", "success");
      setDetected([]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudieron guardar todas las tareas.";
      setPageError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  async function savePlan() {
    const last = [...messages].reverse().find((message) => message.role === "assistant");
    if (!last) return;
    setActionBusy("plan");
    setPageError("");
    try {
      await aiApi.savePlan("chat", conversation?.title ?? null, last.content);
      toast.push("Plan guardado.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo guardar el plan.";
      setPageError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  async function testConnection() {
    setActionBusy("connection");
    setPageError("");
    try {
      setConnection(await aiApi.test());
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo probar la conexión local.";
      setPageError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  async function copyLastAnswer() {
    if (!lastAssistant) return;
    try {
      await navigator.clipboard.writeText(lastAssistant.content);
      toast.push("Respuesta copiada.", "success");
    } catch {
      toast.push("No se pudo copiar la respuesta.", "error");
    }
  }

  const statusTone = useMemo(() => connection?.ok ? "green" : connection?.online ? "gold" : "muted", [connection]);
  const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");

  return (
    <>
      <PageHeader
        eyebrow="IA local"
        title="Appa AI"
        description="Asistente local con Ollama. No requiere OpenAI API para abrir ni para guardar historial."
        actions={
          <>
            <Button variant="secondary" disabled={Boolean(actionBusy)} onClick={testConnection}><Sparkles size={16} /> {actionBusy === "connection" ? "Probando…" : "Probar conexión"}</Button>
            <Button variant="secondary" disabled={Boolean(actionBusy)} onClick={() => setClearOpen(true)}><Trash2 size={16} /> Limpiar</Button>
          </>
        }
      />
      {pageError ? <Card className="mb-4 border-appa-red/20 p-3"><p className="text-sm text-appa-red" role="alert">{pageError}</p></Card> : null}

      <section className="grid grid-cols-[1fr_360px] gap-4 max-[1050px]:grid-cols-1">
        <Card className="grid min-h-[calc(100vh-190px)] grid-rows-[auto_1fr_auto_auto] gap-3 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-appa-soft">Conversación</h2>
              <p className="mt-1 text-xs text-appa-muted">{connection?.message ?? "Estado pendiente"}</p>
            </div>
            <Badge tone={statusTone}>{connection?.ok ? "Ollama conectado" : "Plantillas disponibles"}</Badge>
          </div>

          <div className="appa-scroll grid content-start gap-3 overflow-auto rounded-md border border-white/[0.07] bg-black/20 p-3">
            {!messages.length ? <p className="text-sm text-appa-muted">Escribe una idea, tarea, deber, oferta laboral o prompt que quieras organizar.</p> : null}
            {messages.map((message, index) => (
              <article key={`${message.role}-${index}`} className={`max-w-[78%] rounded-md border px-3 py-2 text-sm leading-6 ${message.role === "user" ? "ml-auto border-appa-gold/25 bg-appa-gold/10 text-appa-soft" : "border-white/10 bg-white/[0.045] text-appa-soft"}`}>
                <span className="mb-1 block text-xs font-semibold text-appa-gold">{message.role === "user" ? "Tú" : "Appa"}</span>
                <p className="whitespace-pre-wrap">{message.content}</p>
              </article>
            ))}
            {loading ? <article className="w-fit rounded-md border border-white/10 bg-white/[0.045] px-3 py-2 text-sm text-appa-muted">Appa está pensando...</article> : null}
          </div>

          <div className="grid grid-cols-[1fr_auto] gap-2">
            <TextArea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder="Planifica mi semana, convierte esto en tareas, resume esta idea..." />
            {loading ? <Button variant="danger" onClick={stop}><Square size={17} /></Button> : <Button variant="primary" onClick={send}><Send size={17} /></Button>}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setInput("Genera un plan de trabajo paso a paso para: ")}><ListChecks size={15} /> Generar plan</Button>
            <Button variant="secondary" onClick={() => setInput("Convierte esto en tareas accionables con recordatorios sugeridos: ")}><Check size={15} /> Convertir en tareas</Button>
            <Button variant="secondary" onClick={copyLastAnswer}><Copy size={15} /> Copiar respuesta</Button>
            <Button variant="secondary" disabled={Boolean(actionBusy)} onClick={savePlan}>{actionBusy === "plan" ? "Guardando…" : "Guardar plan"}</Button>
          </div>
        </Card>

        <div className="grid content-start gap-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center gap-2"><Bot className="text-appa-gold" size={22} /><h2 className="text-sm font-semibold text-appa-soft">Estado local</h2></div>
            <p className="text-sm leading-6 text-appa-muted">{connection?.message ?? "Verificando Ollama..."}</p>
            {connection?.models.length ? <div className="mt-3 flex flex-wrap gap-2">{connection.models.slice(0, 6).map((model) => <Badge key={model} tone="muted">{model}</Badge>)}</div> : null}
            {!connection?.online ? <div className="mt-4 rounded-md border border-white/10 bg-white/[0.035] p-3 text-sm leading-6 text-appa-muted">Instala Ollama, ejecuta <code>ollama pull gemma3:4b</code> y confirma el endpoint en Ajustes.</div> : null}
          </Card>

          <Card className="p-4">
            <h2 className="mb-2 text-sm font-semibold text-appa-soft">Tareas detectadas</h2>
            {detected.length ? (
              <div className="grid gap-2">
                {detected.map((title) => <div key={title} className="rounded-md border border-white/[0.07] bg-white/[0.035] px-3 py-2 text-sm text-appa-soft">{title}</div>)}
                <Button variant="primary" disabled={Boolean(actionBusy)} onClick={saveDetected}>{actionBusy === "tasks" ? "Guardando…" : "Guardar tareas"}</Button>
              </div>
            ) : <p className="text-sm text-appa-muted">Cuando Appa detecte tareas, aparecerán aquí para confirmarlas.</p>}
          </Card>

          <Card className="p-4">
            <h2 className="mb-2 text-sm font-semibold text-appa-soft">PDFs, imágenes y deberes</h2>
            <p className="mb-3 text-sm leading-6 text-appa-muted">Carga bajo demanda. Appa extrae texto cuando el archivo lo permite; para imágenes deja prompts listos para analizar con una herramienta visual.</p>
            <input
              type="file"
              accept=".txt,.md,.csv,.json,.pdf,image/*"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (file.type.startsWith("image/")) {
                  setFileText(`Imagen cargada: ${file.name}. Describe lo que aparece y genera un plan de trabajo/checklist basado en la imagen.`);
                  return;
                }
                const text = await file.text().catch(() => "");
                setFileText(text ? text.slice(0, 12000) : `Archivo cargado: ${file.name}. No se pudo extraer texto legible localmente.`);
              }}
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setInput(`Genera un plan de trabajo y checklist a partir de este contenido:\n\n${fileText}`)}>Plan de trabajo</Button>
              <Button variant="secondary" onClick={() => setInput(`Crea un prompt para ChatGPT con este material:\n\n${fileText}`)}>Prompt ChatGPT</Button>
              <Button variant="secondary" onClick={() => setInput(`Crea un prompt para Codex con este material:\n\n${fileText}`)}>Prompt Codex</Button>
            </div>
          </Card>
        </div>
      </section>
      <ConfirmDialog
        open={clearOpen}
        title="Borrar historial AI"
        description="Se eliminarán todas las conversaciones y mensajes de Appa AI. Esta acción no afecta tus tareas y no se puede deshacer."
        confirmLabel="Borrar historial"
        busy={actionBusy === "clear"}
        error={actionBusy === "clear" ? "" : pageError}
        onConfirm={clear}
        onClose={() => { setClearOpen(false); setPageError(""); }}
      />
    </>
  );
}
