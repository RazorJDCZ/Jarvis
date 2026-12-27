import { useEffect, useState } from "react";
import { Bot, Database, Download, EyeOff, HardDrive, LayoutDashboard, Newspaper, RefreshCcw, Settings as SettingsIcon, Shield, Trash2, TrendingUp } from "lucide-react";
import { aiApi, dashboardApi, dataApi, diagnosticsApi, marketApi, newsApi, settingsApi } from "../../services/appa";
import type { AppSetting, BackupRecord, JarvisBridgeStatus, NewsSource, ServiceHealth } from "../../types/appa";
import { Badge, Button, Card, ConfirmDialog, Input, PageHeader, Select, SectionHeader, Tabs, useToast } from "../../components/ui";
import { localOllamaEndpoint } from "../../utils/ollama";

type Tab = "general" | "appearance" | "dashboard" | "ai" | "news" | "market" | "jobs" | "python" | "privacy" | "data" | "diagnostics";

const tabs: Array<{ id: Tab; label: string }> = [
  { id: "general", label: "General" },
  { id: "appearance", label: "Apariencia" },
  { id: "dashboard", label: "Dashboard" },
  { id: "ai", label: "Appa AI local" },
  { id: "news", label: "Noticias" },
  { id: "market", label: "Mercado" },
  { id: "jobs", label: "Empleos" },
  { id: "python", label: "Python" },
  { id: "privacy", label: "Privacidad" },
  { id: "data", label: "Datos locales" },
  { id: "diagnostics", label: "Diagnostico" }
];

export function SettingsPage() {
  const [tab, setTab] = useState<Tab>("general");
  const [settings, setSettings] = useState<AppSetting[]>([]);
  const [sources, setSources] = useState<NewsSource[]>([]);
  const [endpoint, setEndpoint] = useState("http://localhost:11434");
  const [model, setModel] = useState("gemma3:4b");
  const [aiStatus, setAiStatus] = useState("");
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [health, setHealth] = useState<ServiceHealth[]>([]);
  const [bridge, setBridge] = useState<JarvisBridgeStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadWarning, setLoadWarning] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [actionBusy, setActionBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const toast = useToast();

  useEffect(() => {
    void load();
  }, []);

  async function load() {
    setLoading(true);
    const results = await Promise.allSettled([
      settingsApi.list(),
      newsApi.sources(),
      dataApi.backups(),
      diagnosticsApi.health(),
      diagnosticsApi.jarvisBridge()
    ] as const);
    const warnings: string[] = [];
    const [settingsResult, sourcesResult, backupsResult, healthResult, bridgeResult] = results;
    if (settingsResult.status === "fulfilled") {
      const items = settingsResult.value;
      setSettings(items);
      setEndpoint(items.find((item) => item.key === "ollama_endpoint")?.value || "http://localhost:11434");
      setModel(items.find((item) => item.key === "ollama_model")?.value || "gemma3:4b");
    } else {
      warnings.push("ajustes");
    }
    if (sourcesResult.status === "fulfilled") setSources(sourcesResult.value);
    else warnings.push("fuentes RSS");
    if (backupsResult.status === "fulfilled") setBackups(backupsResult.value);
    else warnings.push("backups");
    if (healthResult.status === "fulfilled") setHealth(healthResult.value);
    else warnings.push("diagnóstico");
    if (bridgeResult.status === "fulfilled") setBridge(bridgeResult.value);
    else warnings.push("estado de Jarvis Bridge");
    setLoadWarning(warnings.length ? `No se pudieron cargar: ${warnings.join(", ")}. Los demás ajustes siguen disponibles.` : "");
    setLoading(false);
  }

  function value(key: string, fallback = "") {
    return settings.find((item) => item.key === key)?.value ?? fallback;
  }

  async function save(key: string, next: string) {
    try {
      const saved = await settingsApi.save(key, next);
      setSettings((current) => [...current.filter((item) => item.key !== key), saved]);
      window.dispatchEvent(new CustomEvent("appa-setting-changed", { detail: { key, value: next } }));
    } catch (error) {
      toast.push(error instanceof Error ? error.message : "No se pudo guardar el ajuste.", "error");
    }
  }

  async function saveAi() {
    const safeEndpoint = localOllamaEndpoint(endpoint);
    if (!safeEndpoint) {
      const message = "Usa únicamente http://localhost:11434 o http://127.0.0.1:11434, sin credenciales ni rutas adicionales.";
      setActionError(message);
      setAiStatus(message);
      return;
    }
    setActionBusy("ai");
    setActionError("");
    try {
      const [savedEndpoint, savedModel] = await Promise.all([
        settingsApi.save("ollama_endpoint", safeEndpoint),
        settingsApi.save("ollama_model", model)
      ]);
      setSettings((current) => [...current.filter((item) => !["ollama_endpoint", "ollama_model"].includes(item.key)), savedEndpoint, savedModel]);
      setEndpoint(safeEndpoint);
      const status = await aiApi.test({ endpoint: safeEndpoint, model });
      setAiStatus(status.message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo guardar o probar Ollama.";
      setActionError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  async function toggleSource(id: string) {
    setActionBusy(`source:${id}`);
    setActionError("");
    try {
      const next = sources.map((source) => source.id === id ? { ...source, enabled: !source.enabled } : source);
      setSources(await newsApi.saveSources(next));
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo actualizar la fuente RSS.";
      setActionError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  async function resetData() {
    setResetBusy(true);
    setResetError("");
    try {
      await settingsApi.resetLocalData();
      await load();
      toast.push("Datos operativos borrados; el backup previo quedó conservado.", "success");
      setResetOpen(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudieron borrar los datos locales.";
      setResetError(message);
      toast.push(message, "error");
    } finally {
      setResetBusy(false);
    }
  }

  async function createBackup() {
    setActionBusy("backup");
    setActionError("");
    try {
      const backup = await dataApi.createBackup();
      setBackups((current) => [backup, ...current]);
      toast.push(`Backup creado: ${backup.fileName}`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo crear el backup.";
      setActionError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  async function exportData(kind: "json" | "tasks" | "jobs") {
    setActionBusy(`export:${kind}`);
    setActionError("");
    try {
      const result = kind === "json" ? await dataApi.exportJson() : kind === "tasks" ? await dataApi.exportTasksCsv() : await dataApi.exportJobsCsv();
      toast.push(`Exportado: ${result.fileName}`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudieron exportar los datos.";
      setActionError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  async function refreshHealth() {
    setActionBusy("health");
    setActionError("");
    const results = await Promise.allSettled([diagnosticsApi.health(), dataApi.backups(), diagnosticsApi.jarvisBridge()] as const);
    if (results[0].status === "fulfilled") setHealth(results[0].value);
    if (results[1].status === "fulfilled") setBackups(results[1].value);
    if (results[2].status === "fulfilled") setBridge(results[2].value);
    if (results.some((result) => result.status === "rejected")) {
      const message = "El diagnóstico se actualizó parcialmente; uno o más servicios no respondieron.";
      setActionError(message);
      toast.push(message, "error");
    } else {
      toast.push("Diagnóstico actualizado.", "success");
    }
    setActionBusy("");
  }

  async function clearHistory() {
    setHistoryBusy(true);
    setHistoryError("");
    try {
      await aiApi.clearHistory();
      toast.push("Historial AI borrado.", "success");
      setHistoryOpen(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo borrar el historial AI.";
      setHistoryError(message);
      toast.push(message, "error");
    } finally {
      setHistoryBusy(false);
    }
  }

  async function restoreDashboard() {
    setActionBusy("dashboard");
    setActionError("");
    try {
      await dashboardApi.restoreLayout();
      toast.push("Layout premium restaurado.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo restaurar el dashboard.";
      setActionError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  async function restoreWatchlist() {
    if (actionBusy) return;
    setActionBusy("watchlist");
    setActionError("");
    try {
      for (const item of ["AAPL", "MSFT", "NVDA", "AMD", "GOOGL", "AMZN", "META", "TSLA", "QQQ", "SPY", "GLD", "SLV"]) {
        await marketApi.saveAsset(item);
      }
      toast.push("Watchlist recomendada restaurada.", "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo restaurar toda la watchlist.";
      setActionError(message);
      toast.push(message, "error");
    } finally {
      setActionBusy("");
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Control"
        title="Configuracion"
        description="Ajustes separados por dominio, con datos locales primero y conexiones externas bajo demanda."
      />

      <Card className="mb-4 p-2"><Tabs value={tab} tabs={tabs} onChange={setTab} /></Card>
      {loading ? <p className="mb-4 font-mono text-xs text-appa-blueSoft" role="status">SINCRONIZANDO CONFIGURACIÓN LOCAL…</p> : null}
      {loadWarning ? <Card className="mb-4 border-appa-red/20 p-3"><p className="text-sm text-appa-red" role="alert">{loadWarning}</p></Card> : null}
      {actionError ? <Card className="mb-4 border-appa-red/20 p-3"><p className="text-sm text-appa-red" role="alert">{actionError}</p></Card> : null}

      {tab === "general" ? (
        <SettingsGrid>
          <Panel icon={<SettingsIcon />} title="General" description="Appa usa SQLite local, Tauri y modulos bajo demanda.">
            <Badge tone="green">Persistencia local activa</Badge>
            <Badge tone="muted">Sin APIs obligatorias al abrir</Badge>
          </Panel>
          <Panel icon={<Shield />} title="Offline" description="Tareas, focus, sistema, noticias guardadas, ultimos precios, empleos guardados, Ollama local y Python funcionan sin internet." />
          <JarvisBridgePanel status={bridge} />
        </SettingsGrid>
      ) : null}

      {tab === "appearance" ? (
        <SettingsGrid>
          <Panel icon={<EyeOff />} title="Apariencia" description="Interfaz arácnida tecnológica con rojo principal y azul secundario.">
            <label>Sidebar compacto<Select value={value("sidebar_compact", "false")} onChange={(event) => save("sidebar_compact", event.target.value)}><option value="false">No</option><option value="true">Si</option></Select></label>
            <label>Tema<Select value={value("theme", "premium-dark")} onChange={(event) => save("theme", event.target.value)}><option value="premium-dark">Spider Core</option></Select></label>
          </Panel>
        </SettingsGrid>
      ) : null}

      {tab === "dashboard" ? (
        <SettingsGrid>
          <Panel icon={<LayoutDashboard />} title="Dashboard" description="Restaurar posiciones, tamanos y visibilidad del layout premium.">
            <Button variant="primary" onClick={restoreDashboard} disabled={Boolean(actionBusy)}><RefreshCcw size={16} /> {actionBusy === "dashboard" ? "Restaurando…" : "Restaurar layout premium"}</Button>
          </Panel>
        </SettingsGrid>
      ) : null}

      {tab === "ai" ? (
        <SettingsGrid>
          <Panel icon={<Bot />} title="Ollama" description="Proveedor local principal. Appa no requiere OpenAI API.">
            <label>Endpoint<Input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} /></label>
            <label>Modelo<Input value={model} onChange={(event) => setModel(event.target.value)} /></label>
            <Button variant="primary" onClick={saveAi} disabled={actionBusy === "ai"}>{actionBusy === "ai" ? "Probando conexión…" : "Guardar y probar conexión"}</Button>
            {aiStatus ? <p className="text-sm text-appa-muted">{aiStatus}</p> : null}
            <p className="rounded-md border border-white/10 bg-white/[0.035] p-3 text-sm leading-6 text-appa-muted">Instala Ollama, ejecuta <code>ollama pull gemma3:4b</code> y verifica que este activo en <code>http://localhost:11434</code>.</p>
          </Panel>
        </SettingsGrid>
      ) : null}

      {tab === "news" ? (
        <SettingsGrid>
          <Panel icon={<Newspaper />} title="Fuentes RSS" description="Fuentes recomendadas reales. Puedes activar o pausar cada una.">
            <div className="grid gap-2">
              {sources.map((source) => <div key={source.id} className="flex items-center justify-between gap-3 rounded-md border border-white/[0.07] bg-white/[0.035] px-3 py-2"><span className="text-sm text-appa-soft">{source.name}</span><Button variant="secondary" disabled={actionBusy === `source:${source.id}`} onClick={() => toggleSource(source.id)}>{actionBusy === `source:${source.id}` ? "Guardando…" : source.enabled ? "Desactivar" : "Activar"}</Button></div>)}
            </div>
          </Panel>
        </SettingsGrid>
      ) : null}

      {tab === "market" ? (
        <SettingsGrid>
          <Panel icon={<TrendingUp />} title="Mercado financiero" description="Cotizaciones e historial desde Yahoo Finance, sin API key. Los datos pueden ser en tiempo real o diferidos según el mercado.">
            <label>Proveedor<Select value={value("market_provider", "yahoo")} onChange={(event) => save("market_provider", event.target.value)}><option value="yahoo">Yahoo Finance</option></Select></label>
            <label>Auto-refresh en Mercado<Select value={value("market_live_refresh_enabled", "false")} onChange={(event) => save("market_live_refresh_enabled", event.target.value)}><option value="false">No</option><option value="true">Sí, cada 5 min dentro de Mercado</option></Select></label>
            <Button variant="secondary" onClick={restoreWatchlist} disabled={Boolean(actionBusy)}>{actionBusy === "watchlist" ? "Restaurando…" : "Restaurar watchlist recomendada"}</Button>
          </Panel>
        </SettingsGrid>
      ) : null}

      {tab === "jobs" ? <SettingsGrid><Panel icon={<Database />} title="Empleos" description="Remotive y Arbeitnow se consultan como APIs publicas. LinkedIn, Indeed, RemoteOK, Remotive, Wellfound y Google Jobs se abren como busquedas externas." /></SettingsGrid> : null}
      {tab === "python" ? <SettingsGrid><Panel icon={<Database />} title="Python Runner" description="La ejecucion ocurre solo cuando presionas Ejecutar. Timeout obligatorio entre 1 y 20 segundos desde backend Rust/Tauri." /></SettingsGrid> : null}
      {tab === "privacy" ? <SettingsGrid><Panel icon={<Shield />} title="Privacidad" description="Pausa o permite consultas externas bajo demanda.">
        <label>Modo privacidad<Select value={value("privacy_mode", "false")} onChange={(event) => save("privacy_mode", event.target.value)}><option value="false">Desactivado</option><option value="true">Activado</option></Select></label>
      </Panel></SettingsGrid> : null}
      {tab === "data" ? <SettingsGrid>
        <Panel icon={<HardDrive />} title="Backups y exportaciones" description="Crea copias locales de SQLite y archivos portables en AppData/Appa.">
          <Button variant="primary" disabled={actionBusy === "backup"} onClick={createBackup}><HardDrive size={16} /> {actionBusy === "backup" ? "Creando backup…" : "Crear backup SQLite"}</Button>
          <Button variant="secondary" disabled={actionBusy === "export:json"} onClick={() => exportData("json")}><Download size={16} /> Exportar todo a JSON</Button>
          <Button variant="secondary" disabled={actionBusy === "export:tasks"} onClick={() => exportData("tasks")}><Download size={16} /> Exportar tareas CSV</Button>
          <Button variant="secondary" disabled={actionBusy === "export:jobs"} onClick={() => exportData("jobs")}><Download size={16} /> Exportar empleos CSV</Button>
          <div className="grid gap-2 pt-2">
            {backups.slice(0, 5).map((backup) => (
              <div key={backup.path} className="rounded-md border border-white/10 bg-white/[0.035] p-2">
                <p className="truncate text-sm text-appa-soft">{backup.fileName}</p>
                <p className="text-xs text-appa-muted">{(backup.sizeBytes / 1024 / 1024).toFixed(2)} MB - {new Date(backup.createdAt).toLocaleString("es-EC")}</p>
              </div>
            ))}
            {!backups.length ? <p className="text-sm text-appa-muted">Aun no hay backups manuales.</p> : null}
          </div>
        </Panel>
        <Panel icon={<Trash2 />} title="Limpieza" description="Borra datos operativos seleccionados; las preferencias y los registros internos se conservan.">
          <Button variant="danger" onClick={() => { setResetError(""); setResetOpen(true); }}><Trash2 size={16} /> Borrar datos locales</Button>
          <Button variant="secondary" onClick={() => { setHistoryError(""); setHistoryOpen(true); }}>Borrar historial AI</Button>
        </Panel>
      </SettingsGrid> : null}
      {tab === "diagnostics" ? <SettingsGrid>
        <Panel icon={<Database />} title="Diagnostico interno" description="Chequeos locales de base, backups y runtime disponible.">
          <Button variant="primary" onClick={refreshHealth} disabled={actionBusy === "health"}><RefreshCcw size={16} /> {actionBusy === "health" ? "Actualizando…" : "Actualizar diagnóstico"}</Button>
          <div className="grid gap-2">
            {health.map((item) => (
              <div key={item.name} className="rounded-md border border-white/10 bg-white/[0.035] p-3">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <strong className="text-sm text-appa-soft">{item.name}</strong>
                  <Badge tone={item.status === "ok" ? "green" : item.status === "warning" ? "gold" : "red"}>{item.status}</Badge>
                </div>
                <p className="break-words text-xs leading-5 text-appa-muted">{item.message}</p>
                {item.latencyMs !== null && item.latencyMs !== undefined ? <p className="mt-1 text-xs text-appa-subtle">{item.latencyMs} ms</p> : null}
              </div>
            ))}
          </div>
        </Panel>
        <JarvisBridgePanel status={bridge} />
      </SettingsGrid> : null}
      <ConfirmDialog
        open={resetOpen}
        title="Borrar datos locales"
        description="Antes de borrar, Appa crea automáticamente un backup SQLite. Después se eliminarán tareas, proyectos, agenda, actividad, recordatorios, sesiones Focus, capturas, documentos, historial AI, ejecuciones Python y datos descargados. Se conservan preferencias, fuentes RSS, activos de Mercado, búsquedas de empleo, automatizaciones y registros internos."
        confirmLabel="Borrar datos seleccionados"
        busy={resetBusy}
        error={resetError}
        onConfirm={resetData}
        onClose={() => { setResetOpen(false); setResetError(""); }}
      />
      <ConfirmDialog
        open={historyOpen}
        title="Borrar historial AI"
        description="Se eliminarán todas las conversaciones y mensajes de Appa AI. Esta acción no afecta tus tareas ni los demás datos locales y no se puede deshacer."
        confirmLabel="Borrar historial"
        busy={historyBusy}
        error={historyError}
        onConfirm={clearHistory}
        onClose={() => { setHistoryOpen(false); setHistoryError(""); }}
      />
    </>
  );
}

function JarvisBridgePanel({ status }: { status: JarvisBridgeStatus | null }) {
  return (
    <Panel
      icon={<Bot />}
      title="Jarvis Bridge"
      description="Canal local autenticado entre Appa y Jarvis; no expone credenciales en la interfaz."
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={status?.running ? "green" : "muted"}>{status?.running ? "Conectado" : "No disponible"}</Badge>
        {status ? <Badge tone="blue">API {status.apiVersion}</Badge> : null}
      </div>
      {status ? <p className="break-words text-sm text-appa-muted">{status.host}:{status.port} · {status.detail}</p> : <p className="text-sm text-appa-muted">El runtime no devolvió el estado del bridge.</p>}
      {status?.capabilities.length ? (
        <div className="flex flex-wrap gap-2" aria-label="Capacidades disponibles">
          {status.capabilities.map((capability) => <Badge key={capability} tone="blue">{capability}</Badge>)}
        </div>
      ) : null}
    </Panel>
  );
}

function SettingsGrid({ children }: { children: React.ReactNode }) {
  return <section className="grid grid-cols-2 gap-4 max-[900px]:grid-cols-1">{children}</section>;
}

function Panel({ icon, title, description, children }: { icon: React.ReactNode; title: string; description: string; children?: React.ReactNode }) {
  return (
    <Card className="p-4">
      <SectionHeader title={title} description={description} action={<span className="text-appa-gold">{icon}</span>} />
      <div className="grid gap-3">{children}</div>
    </Card>
  );
}
