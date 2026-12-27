import type {
  AiConversation,
  AiMessage,
  AppSetting,
  BackupRecord,
  CalendarEvent,
  CalendarEventInput,
  DashboardWidgetLayout,
  DataExportResult,
  DocumentImportResult,
  FocusSession,
  InboxItem,
  LocalDocument,
  LocalDocumentInput,
  Project,
  ProjectInput,
  ActivityEvent,
  JobListing,
  JobSearch,
  JarvisBridgeStatus,
  MarketAsset,
  NewsArticle,
  NewsSource,
  PythonExecutionResult,
  PythonExercise,
  PythonInterpreter,
  SearchResult,
  ServiceHealth,
  Task,
  TaskInput
} from "../types/appa";
import type { SystemMetrics } from "../types/system";
import { fetchText, nativeInvoke } from "./tauri/client";
import { localOllamaEndpoint } from "../utils/ollama";

export class AppaExternalAccessError extends Error {
  constructor(service: string) {
    super(`Modo privacidad activo: ${service} no puede consultar internet hasta que lo permitas.`);
    this.name = "AppaExternalAccessError";
  }
}

export function describeAppaError(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export const settingsApi = {
  list: () => nativeInvoke<AppSetting[]>("get_app_settings"),
  save: (key: string, value: string) => nativeInvoke<AppSetting>("save_app_setting", { key, value }),
  resetLocalData: () => nativeInvoke<void>("reset_local_data")
};

export const dataApi = {
  createBackup: () => nativeInvoke<BackupRecord>("create_manual_backup"),
  backups: () => nativeInvoke<BackupRecord[]>("list_backups"),
  exportJson: () => nativeInvoke<DataExportResult>("export_all_data_json"),
  exportTasksCsv: () => nativeInvoke<DataExportResult>("export_tasks_csv"),
  exportJobsCsv: () => nativeInvoke<DataExportResult>("export_jobs_csv")
};

export const diagnosticsApi = {
  health: () => nativeInvoke<ServiceHealth[]>("get_service_health"),
  jarvisBridge: () => nativeInvoke<JarvisBridgeStatus>("get_jarvis_bridge_status")
};

export const searchApi = {
  query: (query: string) => nativeInvoke<SearchResult[]>("universal_search", { query })
};

export const documentsApi = {
  list: () => nativeInvoke<LocalDocument[]>("get_documents"),
  save: (id: string | null, input: LocalDocumentInput) => nativeInvoke<LocalDocument>("save_document", { id, input }),
  remove: (id: string) => nativeInvoke<void>("delete_document", { id }),
  importPath: (path: string) => nativeInvoke<DocumentImportResult>("import_document_from_path", { path })
};

export const shellApi = {
  openUrl: (url: string) => nativeInvoke<void>("open_external_url", { url }),
  notify: (title: string, body: string) => nativeInvoke<void>("send_native_notification", { title, body }),
  checkDueReminders: () => nativeInvoke<Task[]>("check_due_reminders"),
  snoozeTaskReminder: (id: string, minutes: number) => nativeInvoke<Task>("snooze_task_reminder", { id, minutes })
};

async function settingValue(key: string, fallback: string) {
  const settings = await settingsApi.list();
  return settings.find((setting) => setting.key === key)?.value ?? fallback;
}

async function ensureExternalAccess(service: string) {
  const privacy = await settingValue("privacy_mode", "false");
  if (privacy === "true") throw new AppaExternalAccessError(service);
}

export const taskApi = {
  list: () => nativeInvoke<Task[]>("get_tasks"),
  create: (input: TaskInput) => nativeInvoke<Task>("create_task", { input }),
  update: (id: string, input: TaskInput) => nativeInvoke<Task>("update_task", { id, input }),
  toggle: (id: string, completed: boolean) => nativeInvoke<Task>("toggle_task", { id, completed }),
  remove: (id: string) => nativeInvoke<void>("delete_task", { id })
};

export const inboxApi = {
  list: (includeArchived = false) => nativeInvoke<InboxItem[]>("get_inbox_items", { includeArchived }),
  create: (text: string, source = "quick_capture") => nativeInvoke<InboxItem>("create_inbox_item", { text, source }),
  archive: (id: string, archived = true) => nativeInvoke<InboxItem>("archive_inbox_item", { id, archived }),
  remove: (id: string) => nativeInvoke<void>("delete_inbox_item", { id })
};

export const activityApi = {
  list: (includeRead = true) => nativeInvoke<ActivityEvent[]>("get_activity_events", { includeRead }),
  notifications: () => nativeInvoke<ActivityEvent[]>("get_recent_notifications"),
  markRead: (id: string, read = true) => nativeInvoke<void>("mark_activity_event_read", { id, read }),
  markAllRead: () => nativeInvoke<void>("mark_all_activity_read")
};

export const projectsApi = {
  list: () => nativeInvoke<Project[]>("get_projects"),
  save: (id: string | null, input: ProjectInput) => nativeInvoke<Project>("save_project", { id, input }),
  remove: (id: string) => nativeInvoke<void>("delete_project", { id })
};

export const calendarApi = {
  list: () => nativeInvoke<CalendarEvent[]>("get_calendar_events"),
  save: (id: string | null, input: CalendarEventInput) => nativeInvoke<CalendarEvent>("save_calendar_event", { id, input })
};

export const focusApi = {
  list: () => nativeInvoke<FocusSession[]>("get_focus_sessions"),
  start: (taskId: string | null, taskTitle: string | null, durationMinutes = 25) =>
    nativeInvoke<FocusSession>("start_focus_session", { taskId, taskTitle, durationMinutes }),
  update: (id: string, remainingSeconds: number, status: FocusSession["status"], completed: boolean) =>
    nativeInvoke<FocusSession>("update_focus_session", { id, remainingSeconds, status, completed })
};

export const dashboardApi = {
  layout: () => nativeInvoke<DashboardWidgetLayout[]>("get_dashboard_layout"),
  saveLayout: (widgets: DashboardWidgetLayout[]) => nativeInvoke<DashboardWidgetLayout[]>("save_dashboard_layout", { widgets }),
  restoreLayout: () => nativeInvoke<DashboardWidgetLayout[]>("restore_dashboard_layout")
};

export const systemApi = {
  metrics: () => nativeInvoke<SystemMetrics>("get_system_metrics")
};

function decodeHtml(value: string) {
  const doc = new DOMParser().parseFromString(value, "text/html");
  return (doc.documentElement.textContent || value).replace(/\s+/g, " ").trim();
}

function cleanSummary(value: string) {
  return decodeHtml(value.replace(/<[^>]+>/g, " ")).slice(0, 360);
}

function itemText(node: Element, selector: string) {
  return node.querySelector(selector)?.textContent?.trim() ?? "";
}

function rssLink(node: Element) {
  const link = node.querySelector("link");
  return (link?.getAttribute("href") || link?.textContent || "").trim();
}

function parseRss(xml: string, source: NewsSource): NewsArticle[] {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const queriedAt = new Date().toISOString();
  return Array.from(doc.querySelectorAll("item, entry"))
    .slice(0, 10)
    .map((node, index) => {
      const url = rssLink(node);
      const title = decodeHtml(itemText(node, "title") || "Sin título");
      const key = btoa(unescape(encodeURIComponent(url || `${source.id}-${title}`))).replace(/=+$/g, "").slice(0, 28);
      return {
        id: `${source.id}-${key}-${index}`,
        title,
        source: source.name,
        category: source.category,
        summary: cleanSummary(itemText(node, "description") || itemText(node, "summary") || ""),
        url,
        publishedAt: itemText(node, "pubDate") || itemText(node, "published") || itemText(node, "updated") || queriedAt,
        queriedAt,
        read: false,
        favorite: false
      };
    })
    .filter((item) => item.title && item.url);
}

export const newsApi = {
  sources: () => nativeInvoke<NewsSource[]>("get_news_sources"),
  saveSources: (sources: NewsSource[]) => nativeInvoke<NewsSource[]>("save_news_sources", { sources }),
  cached: () => nativeInvoke<NewsArticle[]>("get_cached_news_articles"),
  updateState: (id: string, patch: { read?: boolean; favorite?: boolean }) =>
    nativeInvoke<void>("update_news_article_state", { id, read: patch.read, favorite: patch.favorite }),
  async refresh() {
    await ensureExternalAccess("Noticias");
    try {
      const articles = await nativeInvoke<NewsArticle[]>("refresh_news_backend");
      return { articles, failed: false, updated: true };
    } catch {
      // Fallback para builds antiguos o errores puntuales de parser backend.
    }
    const sources = (await newsApi.sources()).filter((source) => source.enabled);
    const settled = await Promise.allSettled(sources.map(async (source) => parseRss(await fetchText(source.url), source)));
    const articles = settled.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
    const failed = settled.some((result) => result.status === "rejected");
    if (!articles.length) {
      return { articles: await newsApi.cached(), failed, updated: false };
    }
    const saved = await nativeInvoke<NewsArticle[]>("save_news_articles", { articles });
    return { articles: saved, failed, updated: true };
  }
};

function parseYahooChart(payload: string, asset: MarketAsset): MarketAsset | null {
  const chart = JSON.parse(payload) as {
    chart?: {
      result?: Array<{
        meta?: {
          currency?: string;
          regularMarketPrice?: number;
          regularMarketChangePercent?: number;
          regularMarketDayHigh?: number;
          regularMarketDayLow?: number;
          regularMarketVolume?: number;
          regularMarketTime?: number;
          chartPreviousClose?: number;
          longName?: string;
          shortName?: string;
        };
        timestamp?: number[];
        indicators?: { quote?: Array<{ open?: Array<number | null>; high?: Array<number | null>; low?: Array<number | null>; close?: Array<number | null>; volume?: Array<number | null> }> };
      }>;
    };
  };
  const result = chart.chart?.result?.[0];
  const meta = result?.meta;
  const quote = result?.indicators?.quote?.[0];
  const history = (result?.timestamp ?? []).flatMap((timestamp, index) => {
    const value = quote?.close?.[index];
    return typeof value === "number" && Number.isFinite(value)
      ? [{ label: new Date(timestamp * 1000).toISOString().slice(0, 10), value }]
      : [];
  });
  const close = meta?.regularMarketPrice ?? history.at(-1)?.value;
  if (typeof close !== "number" || !Number.isFinite(close)) return null;
  const last = Math.max(0, (quote?.close?.length ?? 1) - 1);
  const finite = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? value : null;
  const previous = finite(meta?.chartPreviousClose);
  return {
    ...asset,
    name: asset.name === asset.symbol ? meta?.longName ?? meta?.shortName ?? asset.name : asset.name,
    price: close,
    changePercent: finite(meta?.regularMarketChangePercent) ?? (previous && previous > 0 ? ((close - previous) / previous) * 100 : null),
    open: finite(quote?.open?.[last]),
    high: finite(meta?.regularMarketDayHigh) ?? finite(quote?.high?.[last]),
    low: finite(meta?.regularMarketDayLow) ?? finite(quote?.low?.[last]),
    volume: finite(meta?.regularMarketVolume) ?? finite(quote?.volume?.[last]),
    currency: meta?.currency ?? "USD",
    provider: "Yahoo Finance",
    status: "updated",
    dataQuality: "delayed_or_realtime",
    error: null,
    lastUpdated: meta?.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : new Date().toISOString(),
    history
  };
}

export const marketApi = {
  assets: () => nativeInvoke<MarketAsset[]>("get_market_assets"),
  saveAsset: (symbol: string, name?: string, assetType?: string) =>
    nativeInvoke<MarketAsset[]>("save_market_asset", { input: { symbol, name, assetType } }),
  removeAsset: (symbol: string) => nativeInvoke<MarketAsset[]>("delete_market_asset", { symbol }),
  savePrices: (assets: MarketAsset[]) => nativeInvoke<MarketAsset[]>("save_market_prices", { assets }),
  async refresh() {
    await ensureExternalAccess("Mercado");
    try {
      return await nativeInvoke<MarketAsset[]>("refresh_market_prices_backend");
    } catch {
      // Fallback para builds antiguos o errores puntuales de proveedor backend.
    }
    const assets = await marketApi.assets();
    const enabled = assets.filter((asset) => asset.enabled);
    const settled = await Promise.allSettled(
      enabled.map(async (asset) => {
        const symbol = encodeURIComponent(asset.symbol.trim().toUpperCase());
        return parseYahooChart(
          await fetchText(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=1mo&interval=1d&events=history`, 8000),
          asset
        );
      })
    );
    const bySymbol = new Map<string, MarketAsset>();
    settled.forEach((result, index) => {
      const base = enabled[index];
      const value = result.status === "fulfilled" ? result.value : null;
      bySymbol.set(
        base.symbol,
        value ?? {
          ...base,
          status: base.price ? "pending" : "error",
          dataQuality: base.price ? "cache" : "delayed_or_realtime",
          error: base.price ? "No se pudo actualizar; se conserva el último precio." : "No se obtuvo precio desde el proveedor.",
          lastUpdated: base.lastUpdated
        }
      );
    });
    return marketApi.savePrices(assets.map((asset) => bySymbol.get(asset.symbol) ?? asset));
  }
};

export const jobsApi = {
  searches: () => nativeInvoke<JobSearch[]>("get_job_searches"),
  createSearch: (input: Omit<JobSearch, "id" | "createdAt" | "updatedAt">) =>
    nativeInvoke<JobSearch>("create_job_search", { input }),
  deleteSearch: (id: string) => nativeInvoke<void>("delete_job_search", { id }),
  listings: () => nativeInvoke<JobListing[]>("get_job_listings"),
  upsert: (input: Partial<JobListing> & Pick<JobListing, "title" | "company">) =>
    nativeInvoke<JobListing>("upsert_job_listing", { input }),
  status: (id: string, status: JobListing["status"], notes?: string | null) =>
    nativeInvoke<JobListing>("update_job_status", { id, status, notes }),
  externalUrl(search: Pick<JobSearch, "title" | "location">, provider = "linkedin") {
    const query = encodeURIComponent(`${search.title} ${search.location ?? ""}`.trim());
    if (provider === "indeed") return `https://www.indeed.com/jobs?q=${query}`;
    if (provider === "remoteok") return `https://remoteok.com/remote-${encodeURIComponent(search.title.toLowerCase().replace(/\s+/g, "-"))}-jobs`;
    if (provider === "remotive") return `https://remotive.com/remote-jobs/search?search=${query}`;
    if (provider === "wellfound") return `https://wellfound.com/jobs?query=${query}`;
    if (provider === "google") return `https://www.google.com/search?q=${query}+jobs`;
    return `https://www.linkedin.com/jobs/search/?keywords=${query}`;
  },
  async run(search: JobSearch) {
    await ensureExternalAccess("Radar de Empleos");
    try {
      return await nativeInvoke<JobListing[]>("run_job_search_backend", { search });
    } catch {
      // Fallback para builds antiguos o errores puntuales del backend.
    }
    const results: JobListing[] = [];
    const query = encodeURIComponent(search.title);
    if (search.mode !== "presencial") {
      try {
        const remotive = JSON.parse(await fetchText(`https://remotive.com/api/remote-jobs?search=${query}`, 5500)) as {
          jobs?: Array<{ id: number; title: string; company_name: string; candidate_required_location: string; url: string; description: string; publication_date: string }>;
        };
        results.push(
          ...(remotive.jobs ?? []).slice(0, 18).map((job) => ({
            id: `remotive-${job.id}`,
            title: job.title,
            company: job.company_name,
            location: job.candidate_required_location || "Remote",
            mode: "remoto" as const,
            level: search.level === "cualquiera" ? "junior" as const : search.level,
            source: "Remotive",
            url: job.url,
            description: cleanSummary(job.description),
            status: "result" as const,
            postedAt: job.publication_date,
            updatedAt: new Date().toISOString()
          }))
        );
      } catch {
        // Connector unavailable; external links remain available.
      }
    }
    try {
      const arbeitnow = JSON.parse(await fetchText("https://www.arbeitnow.com/api/job-board-api", 5500)) as {
        data?: Array<{ slug: string; title: string; company_name: string; location: string; remote: boolean; url: string; description: string; created_at: number }>;
      };
      const first = search.title.toLowerCase().split(" ")[0];
      results.push(
        ...(arbeitnow.data ?? [])
          .filter((job) => `${job.title} ${job.company_name} ${job.location}`.toLowerCase().includes(first))
          .slice(0, 12)
          .map((job) => ({
            id: `arbeitnow-${job.slug}`,
            title: job.title,
            company: job.company_name,
            location: job.location || (job.remote ? "Remote" : ""),
            mode: job.remote ? "remoto" as const : "presencial" as const,
            level: search.level === "cualquiera" ? "junior" as const : search.level,
            source: "Arbeitnow",
            url: job.url,
            description: cleanSummary(job.description),
            status: "result" as const,
            postedAt: new Date(job.created_at * 1000).toISOString(),
            updatedAt: new Date().toISOString()
          }))
      );
    } catch {
      // Connector unavailable; external links remain available.
    }
    return results;
  }
};

export interface AiConfig {
  endpoint: string;
  model: string;
}

const SYSTEM_PROMPT =
  "Eres Appa AI, un asistente local de productividad. Ayudas al usuario a organizar tareas, planificar deberes, crear recordatorios, analizar ofertas laborales, generar prompts para ChatGPT/Codex, resumir información y convertir ideas en acciones claras.";

async function jsonWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json() as T;
  } finally {
    window.clearTimeout(timeout);
  }
}

export const aiApi = {
  conversations: () => nativeInvoke<AiConversation[]>("get_ai_conversations"),
  createConversation: (title: string) => nativeInvoke<AiConversation>("create_ai_conversation", { title }),
  messages: (conversationId: string) => nativeInvoke<AiMessage[]>("get_ai_messages", { conversationId }),
  saveMessage: (conversationId: string, role: "user" | "assistant", content: string) =>
    nativeInvoke<AiMessage>("save_ai_message", { conversationId, role, content }),
  clearHistory: () => nativeInvoke<void>("clear_ai_history"),
  savePlan: (sourceType: string, sourceName: string | null, content: string) =>
    nativeInvoke<void>("save_ai_plan", { input: { sourceType, sourceName, content } }),
  async config(): Promise<AiConfig> {
    const settings = await settingsApi.list();
    return {
      endpoint: settings.find((item) => item.key === "ollama_endpoint")?.value || "http://localhost:11434",
      model: settings.find((item) => item.key === "ollama_model")?.value || "gemma3:4b"
    };
  },
  async test(config?: AiConfig) {
    const current = config ?? await aiApi.config();
    const endpoint = localOllamaEndpoint(current.endpoint);
    if (!endpoint) {
      return { ok: false, online: false, models: [], message: "Por privacidad, Appa solo permite Ollama local en localhost:11434 o 127.0.0.1:11434." };
    }
    try {
      const data = await jsonWithTimeout<{ models?: Array<{ name: string }> }>(`${endpoint}/api/tags`, undefined, 4500);
      const models = data.models?.map((model) => model.name) ?? [];
      return { ok: models.includes(current.model), online: true, models, message: models.includes(current.model) ? "Ollama conectado." : "Ollama responde, pero el modelo no está instalado." };
    } catch {
      return { ok: false, online: false, models: [], message: "No se detectó Ollama en este equipo." };
    }
  },
  async chat(messages: AiMessage[]) {
    const config = await aiApi.config();
    const status = await aiApi.test(config);
    if (!status.ok) return { connected: false, content: status.message };
    const endpoint = localOllamaEndpoint(config.endpoint);
    if (!endpoint) return { connected: false, content: "El endpoint de Ollama no es local o no está permitido." };
    try {
      const data = await jsonWithTimeout<{ message?: { content?: string } }>(`${endpoint}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: "system", content: SYSTEM_PROMPT }, ...messages.map(({ role, content }) => ({ role, content }))],
          stream: false
        })
      }, 24000);
      return { connected: true, content: data.message?.content || "El modelo local no devolvió contenido." };
    } catch {
      return { connected: false, content: "No pude comunicarme con el modelo local. Revisa Ollama y el modelo configurado." };
    }
  },
  async chatStream(messages: AiMessage[], onDelta: (delta: string) => void, signal?: AbortSignal) {
    const config = await aiApi.config();
    const endpoint = localOllamaEndpoint(config.endpoint);
    if (!endpoint) throw new Error("El endpoint de Ollama debe ser local y usar el puerto 11434.");
    const response = await fetch(`${endpoint}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: "system", content: SYSTEM_PROMPT }, ...messages.map(({ role, content }) => ({ role, content }))],
        stream: true
      })
    });
    if (!response.ok || !response.body) throw new Error(`Ollama respondio con HTTP ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let content = "";
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const payload = JSON.parse(line) as { message?: { content?: string }; done?: boolean };
        const delta = payload.message?.content ?? "";
        if (delta) {
          content += delta;
          onDelta(delta);
        }
      }
    }
    return { connected: true, content };
  },
  detectTasks(text: string) {
    return text
      .split(/\s+y\s+|[,;.]\s*/i)
      .map((part) => part.trim())
      .filter((part) => /tengo que|debo|hay que|necesito|entregar|estudiar|hacer|preparar|terminar/i.test(part))
      .map((part) => part.replace(/^(tengo que|debo|hay que|necesito)\s+/i, "").trim())
      .filter((title) => title.length > 3);
  }
};

export const pythonApi = {
  exercises: () => nativeInvoke<PythonExercise[]>("get_python_exercises"),
  save: (id: string | null, title: string, code: string) => nativeInvoke<PythonExercise>("save_python_exercise", { id, title, code }),
  duplicate: (id: string) => nativeInvoke<PythonExercise>("duplicate_python_exercise", { id }),
  remove: (id: string) => nativeInvoke<void>("delete_python_exercise", { id }),
  interpreters: () => nativeInvoke<PythonInterpreter[]>("detect_python_interpreters"),
  results: (exerciseId?: string | null) => nativeInvoke<PythonExecutionResult[]>("get_python_results", { exerciseId }),
  run: (code: string, exerciseId?: string | null, timeoutSeconds = 6, interpreter?: string | null) =>
    nativeInvoke<PythonExecutionResult>("run_python_code", { input: { code, exerciseId, timeoutSeconds, interpreter } })
};
