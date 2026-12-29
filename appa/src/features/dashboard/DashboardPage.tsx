import { Children, useEffect, useMemo, useState } from "react";
import { DndContext, PointerSensor, closestCenter, type DragEndEvent, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy } from "@dnd-kit/sortable";
import {
  ArrowUpRight,
  Bot,
  BriefcaseBusiness,
  CheckSquare,
  Clock3,
  Cpu,
  Gauge,
  HardDrive,
  MemoryStick,
  Network,
  Newspaper,
  Play,
  RefreshCcw,
  RotateCcw,
  SlidersHorizontal,
  Target,
  Thermometer,
  TrendingUp,
  Zap
} from "lucide-react";
import { Badge, Button, CommandButton, PageHeader, useToast } from "../../components/ui";
import { CodexQuota } from "./CodexQuota";
import { MiniChart } from "../../components/charts/MiniChart";
import { dashboardApi, jobsApi, marketApi, newsApi, shellApi, taskApi } from "../../services/appa";
import { formatFocusTime, useFocusSession } from "../../hooks/useFocusSession";
import { usePremiumSystemMetrics } from "../../hooks/usePremiumSystemMetrics";
import type { DashboardWidgetLayout, JobListing, JobSearch, MarketAsset, NewsArticle, Task, WidgetSize } from "../../types/appa";
import { formatCurrency, percent, shortDate, validDate } from "../../utils/format";
import { WidgetShell } from "./WidgetShell";
import { useAppaDataRefresh } from "../../hooks/useAppaDataChanged";

const titles: Record<string, string> = {
  daily: "Resumen diario",
  tasks: "Tareas de hoy",
  focus: "Focus Mode",
  system: "Estado de tu PC",
  market: "Mercado tech",
  ai: "Appa AI",
  news: "IA y tecnología",
  jobs: "Oportunidades",
  quick: "Accesos rápidos"
};

const premiumLayout: DashboardWidgetLayout[] = [
  { widgetId: "daily", position: 0, visible: true, size: "wide", expanded: false },
  { widgetId: "tasks", position: 1, visible: true, size: "medium", expanded: false },
  { widgetId: "system", position: 2, visible: true, size: "wide", expanded: false },
  { widgetId: "focus", position: 3, visible: true, size: "medium", expanded: false },
  { widgetId: "news", position: 4, visible: true, size: "wide", expanded: false },
  { widgetId: "jobs", position: 5, visible: true, size: "medium", expanded: false },
  { widgetId: "market", position: 6, visible: true, size: "medium", expanded: false },
  { widgetId: "ai", position: 7, visible: true, size: "medium", expanded: false },
  { widgetId: "quick", position: 8, visible: true, size: "medium", expanded: false }
];

type JobCard =
  | { kind: "listing"; id: string; title: string; meta: string; item: JobListing }
  | { kind: "search"; id: string; title: string; meta: string; item: JobSearch };

export function DashboardPage() {
  const [layout, setLayout] = useState<DashboardWidgetLayout[]>(premiumLayout);
  const [customizing, setCustomizing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [news, setNews] = useState<NewsArticle[]>([]);
  const [market, setMarket] = useState<MarketAsset[]>([]);
  const [jobs, setJobs] = useState<JobListing[]>([]);
  const [searches, setSearches] = useState<JobSearch[]>([]);
  const { push } = useToast();
  const { active, remaining, todayCompleted, mutating, error: focusError, start, pause, resume, stop } = useFocusSession();
  const { history, percentages, metrics, error: metricsError } = usePremiumSystemMetrics(5);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  useEffect(() => {
    void load();
  }, []);

  useAppaDataRefresh(["tasks"], refreshTasks);

  async function refreshTasks() {
    setTasks(await taskApi.list());
  }

  async function load() {
    setRefreshing(true);
    try {
      const [layoutData, taskData, newsData, marketData, jobData, searchData] = await Promise.all([
        dashboardApi.layout().catch(() => premiumLayout),
        taskApi.list().catch(() => []),
        newsApi.cached().catch(() => []),
        marketApi.assets().catch(() => []),
        jobsApi.listings().catch(() => []),
        jobsApi.searches().catch(() => [])
      ]);
      setLayout(layoutData.length ? layoutData : premiumLayout);
      setTasks(taskData);
      setNews(newsData);
      setMarket(marketData);
      setJobs(jobData);
      setSearches(searchData);
    } finally {
      setRefreshing(false);
    }
  }

  async function save(next: DashboardWidgetLayout[]) {
    const positioned = next.map((item, index) => ({ ...item, position: index }));
    setLayout(positioned);
    await dashboardApi.saveLayout(positioned).catch(() => push("No pude guardar la distribución.", "error"));
  }

  function onDragEnd(event: DragEndEvent) {
    if (!customizing || !event.over || event.active.id === event.over.id) return;
    const oldIndex = layout.findIndex((item) => item.widgetId === event.active.id);
    const newIndex = layout.findIndex((item) => item.widgetId === event.over?.id);
    void save(arrayMove(layout, oldIndex, newIndex));
  }

  async function restore() {
    setCustomizing(false);
    setLayout(await dashboardApi.restoreLayout().catch(() => premiumLayout));
  }

  function navigate(route: string) {
    window.dispatchEvent(new CustomEvent("appa-route", { detail: route }));
  }

  async function openNews(item: NewsArticle) {
    if (!item.url) {
      navigate("news");
      return;
    }
    try {
      await shellApi.openUrl(item.url);
      if (!item.read) {
        setNews((current) => current.map((article) => article.id === item.id ? { ...article, read: true } : article));
        await newsApi.updateState(item.id, { read: true }).catch(() => undefined);
      }
    } catch (error) {
      push(error instanceof Error ? error.message : "No pude abrir la noticia.", "error");
    }
  }

  async function openJob(card: JobCard) {
    if (card.kind === "listing" && !card.item.url) {
      navigate("jobs");
      return;
    }
    const url = card.kind === "listing" ? card.item.url : jobsApi.externalUrl(card.item);
    if (!url) {
      navigate("jobs");
      return;
    }
    try {
      await shellApi.openUrl(url);
    } catch (error) {
      push(error instanceof Error ? error.message : "No pude abrir la oportunidad.", "error");
    }
  }

  const pending = tasks.filter((task) => !task.completed);
  const todayKey = new Date().toDateString();
  const today = pending.filter((task) => validDate(task.dueDate)?.toDateString() === todayKey);
  const overdue = pending.filter((task) => {
    const due = validDate(task.dueDate);
    return Boolean(due && due.getTime() < Date.now() && due.toDateString() !== todayKey);
  });
  const unread = news.filter((item) => !item.read);
  const priced = market.filter((asset) => asset.price !== null && asset.price !== undefined);
  const savedJobs = jobs.filter((job) => ["saved", "interested", "preparing", "applied", "interview", "offer"].includes(job.status));
  const visible = layout.filter((item) => item.visible).sort((a, b) => a.position - b.position);
  const jobCards = useMemo<JobCard[]>(() => {
    const prioritized = [...jobs].sort((left, right) => {
      const leftPriority = ["applied", "interview", "offer", "saved", "interested", "preparing"].indexOf(left.status);
      const rightPriority = ["applied", "interview", "offer", "saved", "interested", "preparing"].indexOf(right.status);
      return (leftPriority < 0 ? 99 : leftPriority) - (rightPriority < 0 ? 99 : rightPriority);
    });
    if (prioritized.length) {
      return prioritized.slice(0, 3).map((item) => ({
        kind: "listing",
        id: item.id,
        title: item.title,
        meta: item.company || item.source || "Oferta",
        item
      }));
    }
    return searches.slice(0, 3).map((item) => ({
      kind: "search",
      id: item.id,
      title: item.title,
      meta: item.location || "Buscar en LinkedIn",
      item
    }));
  }, [jobs, searches]);

  const widget = (id: string) => {
    if (id === "daily") {
      return (
        <div className="grid gap-4">
          <p className="max-w-3xl text-sm leading-6 text-appa-muted">
            Hoy tienes <strong className="text-appa-soft">{today.length || pending.length}</strong> tareas relevantes,
            <strong className="text-appa-soft"> {todayCompleted}</strong> sesiones focus completadas y tu CPU está en
            <strong className="text-appa-soft"> {percentages.cpu.toFixed(0)}%</strong>.
          </p>
          <div className="grid grid-cols-3 gap-2 max-[620px]:grid-cols-1">
            <SummaryStat label="Pendientes" value={pending.length} helper={overdue.length ? `${overdue.length} vencida(s)` : "Al día"} tone={overdue.length ? "red" : "green"} />
            <SummaryStat label="Noticias" value={unread.length} helper="Sin leer" tone={unread.length ? "gold" : "muted"} />
            <SummaryStat label="Empleos" value={savedJobs.length} helper="En seguimiento" tone={savedJobs.length ? "blue" : "muted"} />
          </div>
        </div>
      );
    }
    if (id === "tasks") {
      const list = (today.length ? today : pending).slice(0, 3);
      return (
        <WidgetList empty="Sin tareas para hoy." actionLabel="Abrir tareas" onAction={() => navigate("tasks")}>
          {list.map((task) => (
            <DashboardRow key={task.id} title={task.title} meta={shortDate(task.dueDate)} tone={task.priority === "alta" ? "red" : "gold"} onClick={() => navigate("tasks")} />
          ))}
        </WidgetList>
      );
    }
    if (id === "focus") {
      const task = pending[0] ?? null;
      return (
        <div className="grid gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-sm border border-appa-gold/20 bg-appa-gold/10">
              <Target className="text-appa-gold" size={22} />
            </span>
            <div className="min-w-0">
              <strong className="block text-3xl font-semibold tabular-nums text-appa-soft">{formatFocusTime(remaining)}</strong>
              <span className="block truncate text-xs text-appa-muted">{active ? active.taskTitle || "Sesión activa" : `${todayCompleted} completada(s) hoy`}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {!active ? <Button variant="primary" disabled={mutating} onClick={() => start(task)}><Play size={15} /> Iniciar focus</Button> : active.status === "paused" ? <Button variant="primary" disabled={mutating} onClick={resume}>Reanudar</Button> : <Button variant="secondary" disabled={mutating} onClick={pause}>Pausar</Button>}
            {active ? <Button variant="ghost" disabled={mutating} onClick={stop}>Detener</Button> : null}
          </div>
          {focusError ? <p className="break-words text-xs text-appa-red" role="alert">{focusError}</p> : null}
        </div>
      );
    }
    if (id === "system") {
      const freeDisk = Math.max(0, (metrics?.disk_total ?? 0) - (metrics?.disk_used ?? 0));
      return (
        <div className="grid gap-4">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/[0.06] pb-3 text-xs text-appa-muted">
            <strong className="max-w-full truncate text-appa-soft" title={metrics?.host_name}>{metrics?.host_name || "Equipo local"}</strong>
            <span className="truncate">{metrics?.os_name || "Windows"}</span>
            <span>{metrics?.cpu_cores || 0} núcleos lógicos</span>
            <span>{metrics ? formatUptime(metrics.uptime_seconds) : "Iniciando métricas"}</span>
          </div>
          <div className="grid min-w-0 grid-cols-[minmax(0,1.2fr)_minmax(250px,.8fr)] gap-4 max-[980px]:grid-cols-1">
            <div className="grid min-w-0 gap-3">
              <MiniChart data={history.map((point) => ({ label: point.time, value: point.cpu }))} height={92} />
              <div className="grid grid-cols-2 gap-2 max-[520px]:grid-cols-1">
                <MetricTile icon={<Cpu size={14} />} label="CPU" value={`${percentages.cpu.toFixed(0)}%`} percent={percentages.cpu} />
                <MetricTile icon={<MemoryStick size={14} />} label="RAM" value={`${percentages.ram.toFixed(0)}%`} detail={metrics ? `${formatBytes(metrics.ram_used)} / ${formatBytes(metrics.ram_total)}` : "Midiendo"} percent={percentages.ram} />
                <MetricTile icon={<HardDrive size={14} />} label="Disco libre" value={metrics ? formatBytes(freeDisk) : "—"} detail={metrics ? `${metrics.disk_count} unidad(es)` : undefined} percent={100 - percentages.disk} />
                <MetricTile icon={<Thermometer size={14} />} label="Temperatura" value={metrics?.temperature != null ? `${metrics.temperature.toFixed(0)} °C` : "No disponible"} />
              </div>
            </div>
            <div className="grid min-w-0 content-start gap-2">
              <SystemFact icon={<Gauge size={14} />} label="Procesador" value={metrics?.cpu_name || "Detectando hardware"} />
              <SystemFact icon={<Network size={14} />} label="Red acumulada" value={metrics ? `↓ ${formatBytes(metrics.network_received)}  ↑ ${formatBytes(metrics.network_transmitted)}` : "Midiendo"} />
              <SystemFact icon={<Clock3 size={14} />} label="Procesos activos" value={metrics ? String(metrics.process_count) : "—"} />
              <div className="mt-1 min-w-0">
                <span className="font-tech text-[9px] uppercase tracking-[0.12em] text-appa-muted">Mayor uso de CPU</span>
                <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
                  {(metrics?.processes ?? []).slice(0, 3).map((process) => (
                    <Badge key={process.pid} tone="muted" className="max-w-full" >
                      <span className="max-w-32 truncate" title={process.name}>{process.name}</span>
                      <span>{process.cpu_usage.toFixed(1)}%</span>
                    </Badge>
                  ))}
                  {!metrics?.processes.length ? <span className="text-xs text-appa-muted">Sin datos todavía</span> : null}
                </div>
              </div>
            </div>
          </div>
          {metricsError ? <p className="break-words text-xs text-appa-red" role="alert">{metricsError}</p> : null}
        </div>
      );
    }
    if (id === "market") {
      return (
        <WidgetList empty="Sin precios guardados. Actualiza Mercado bajo demanda." actionLabel="Abrir mercado" onAction={() => navigate("market")}>
          {market.slice(0, 4).map((asset) => (
            <DashboardRow key={asset.symbol} title={`${asset.symbol} ${asset.price ? formatCurrency(asset.price, asset.currency) : "pendiente"}`} meta={asset.changePercent != null ? percent(asset.changePercent) : "sin variación"} tone={(asset.changePercent ?? 0) >= 0 ? "green" : "red"} onClick={() => navigate("market")} />
          ))}
        </WidgetList>
      );
    }
    if (id === "news") {
      return (
        <WidgetList empty="No hay noticias guardadas. Abre Noticias y actualiza RSS." actionLabel="Ver todas las noticias" onAction={() => navigate("news")}>
          {news.slice(0, 4).map((item) => (
            <DashboardRow key={item.id} title={item.title} meta={item.source} tone={item.read ? "muted" : "gold"} external onClick={() => void openNews(item)} />
          ))}
        </WidgetList>
      );
    }
    if (id === "jobs") {
      return (
        <WidgetList empty="Crea o ejecuta búsquedas en Radar de Empleos." actionLabel="Abrir radar de empleos" onAction={() => navigate("jobs")}>
          {jobCards.map((card) => (
            <DashboardRow key={`${card.kind}-${card.id}`} title={card.title} meta={card.meta} tone="blue" external onClick={() => void openJob(card)} />
          ))}
        </WidgetList>
      );
    }
    if (id === "quick") {
      return (
        <div className="grid grid-cols-1 gap-2">
          <CommandButton icon={<CheckSquare size={15} />} title="Nueva tarea" subtitle="Planifica en Appa" onClick={() => navigate("tasks")} />
          <CommandButton icon={<Zap size={15} />} title={mutating ? "Procesando…" : "Focus rápido"} subtitle="25 minutos" onClick={() => { if (!mutating) void start(pending[0] ?? null); }} />
        </div>
      );
    }
    return (
      <div className="grid gap-3 text-sm leading-6 text-appa-muted">
        <Bot className="text-appa-gold" size={22} />
        <p>Asistente local listo para planificar, resumir y convertir ideas en acciones.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="muted">Ollama bajo demanda</Badge>
          <Button variant="ghost" onClick={() => navigate("ai")}>Abrir Appa AI <ArrowUpRight size={14} /></Button>
        </div>
      </div>
    );
  };

  return (
    <>
      <PageHeader
        eyebrow="Centro personal"
        title="Dashboard Appa"
        description="Tu día, tus oportunidades y el estado real del equipo en una vista ordenada y accionable."
        actions={
          <>
            <Button variant={customizing ? "primary" : "secondary"} onClick={() => setCustomizing((value) => !value)}><SlidersHorizontal size={16} /> {customizing ? "Listo" : "Personalizar"}</Button>
            <Button variant="secondary" onClick={restore}><RotateCcw size={16} /> Restaurar</Button>
            <Button variant="primary" disabled={refreshing} onClick={() => void load()}><RefreshCcw className={refreshing ? "animate-spin" : ""} size={16} /> {refreshing ? "Actualizando" : "Actualizar"}</Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-4 gap-2 max-[860px]:grid-cols-2 max-[480px]:grid-cols-1">
        <StatusPill icon={<Cpu size={14} />} label="PC local" value={`${percentages.cpu.toFixed(0)}% CPU`} tone="green" />
        <StatusPill icon={<Newspaper size={14} />} label="Noticias" value={`${unread.length} sin leer`} tone={unread.length ? "gold" : "muted"} />
        <StatusPill icon={<TrendingUp size={14} />} label="Mercado" value={`${priced.length} con precio`} tone={priced.length ? "green" : "muted"} />
        <StatusPill icon={<BriefcaseBusiness size={14} />} label="Empleos" value={`${savedJobs.length} seguidos`} tone={savedJobs.length ? "blue" : "muted"} />
      </div>

      {customizing ? <p className="mb-3 rounded-sm border border-appa-gold/15 bg-appa-gold/[0.04] px-3 py-2 text-sm leading-6 text-appa-muted">Modo personalizar activo: mueve widgets, cambia su tamaño u oculta secciones. Los tamaños ahora respetan una cuadrícula 8+4 sin huecos.</p> : null}

      <CodexQuota />

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={visible.map((item) => item.widgetId)} strategy={rectSortingStrategy}>
          <section className="dashboard-grid grid grid-cols-12 items-start gap-3 max-[1180px]:grid-cols-6 max-[820px]:grid-cols-1 [&>*]:max-[820px]:col-span-1">
            {visible.map((item) => (
              <WidgetShell
                key={item.widgetId}
                id={item.widgetId}
                title={titles[item.widgetId] ?? item.widgetId}
                size={item.size}
                customizing={customizing}
                onHide={() => void save(layout.map((widget) => widget.widgetId === item.widgetId ? { ...widget, visible: false } : widget))}
                onSize={(size: WidgetSize) => void save(layout.map((widget) => widget.widgetId === item.widgetId ? { ...widget, size } : widget))}
              >
                {widget(item.widgetId)}
              </WidgetShell>
            ))}
          </section>
        </SortableContext>
      </DndContext>
    </>
  );
}

function WidgetList({ children, empty, actionLabel, onAction }: { children: React.ReactNode; empty: string; actionLabel: string; onAction: () => void }) {
  return (
    <div className="grid min-w-0 gap-2">
      {Children.count(children) > 0 ? children : <p className="min-h-12 break-words text-sm leading-6 text-appa-muted">{empty}</p>}
      <button type="button" className="focus-outline mt-1 flex w-fit items-center gap-1 text-xs font-semibold text-appa-blueSoft transition hover:text-appa-gold" onClick={onAction}>
        {actionLabel} <ArrowUpRight size={13} />
      </button>
    </div>
  );
}

function DashboardRow({ title, meta, tone, onClick, external = false }: { title: string; meta: string; tone: "gold" | "green" | "red" | "blue" | "muted"; onClick?: () => void; external?: boolean }) {
  const content = (
    <>
      <span className="min-w-0 flex-1 break-words text-left text-sm leading-5 text-appa-soft">{title}</span>
      <span className="flex max-w-[42%] shrink-0 items-center gap-1.5">
        <Badge tone={tone} className="max-w-full"><span className="truncate">{meta}</span></Badge>
        {external ? <ArrowUpRight className="shrink-0 text-appa-blueSoft" size={14} aria-hidden="true" /> : null}
      </span>
    </>
  );
  const className = "focus-outline flex min-h-12 w-full min-w-0 items-center justify-between gap-3 rounded-md border border-white/[0.07] bg-white/[0.028] px-3 py-2.5 transition hover:border-appa-gold/28 hover:bg-appa-gold/[0.045]";
  return onClick ? <button type="button" className={className} onClick={onClick} aria-label={`${title}. ${external ? "Abrir enlace" : "Abrir sección"}`}>{content}</button> : <div className={className}>{content}</div>;
}

function SummaryStat({ label, value, helper, tone }: { label: string; value: number; helper: string; tone: "gold" | "green" | "red" | "blue" | "muted" }) {
  return (
    <div className="min-w-0 rounded-sm border border-white/[0.06] bg-white/[0.025] px-3 py-2.5">
      <span className="block font-tech text-[9px] uppercase tracking-[0.12em] text-appa-muted">{label}</span>
      <div className="mt-1 flex min-w-0 items-end justify-between gap-2">
        <strong className="text-2xl tabular-nums text-appa-soft">{value}</strong>
        <Badge tone={tone} className="max-w-[70%]"><span className="truncate">{helper}</span></Badge>
      </div>
    </div>
  );
}

function StatusPill({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: "gold" | "green" | "blue" | "muted" }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-sm border border-white/[0.06] bg-white/[0.025] px-3 py-2">
      <span className={tone === "green" ? "text-appa-green" : tone === "blue" ? "text-appa-blueSoft" : tone === "gold" ? "text-appa-gold" : "text-appa-muted"}>{icon}</span>
      <span className="min-w-0">
        <span className="block truncate font-tech text-[9px] uppercase tracking-[0.1em] text-appa-muted">{label}</span>
        <strong className="block truncate text-xs text-appa-soft">{value}</strong>
      </span>
    </div>
  );
}

function MetricTile({ icon, label, value, detail, percent: valuePercent }: { icon: React.ReactNode; label: string; value: string; detail?: string; percent?: number }) {
  const safePercent = valuePercent == null ? null : Math.max(0, Math.min(100, valuePercent));
  return (
    <div className="min-w-0 rounded-sm border border-appa-blue/10 bg-appa-blue/[0.025] p-2.5">
      <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 text-appa-muted">{icon}<span className="truncate">{label}</span></span>
        <strong className="shrink-0 tabular-nums text-appa-soft">{value}</strong>
      </div>
      {safePercent != null ? <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.06]"><span className="block h-full rounded-full bg-gradient-to-r from-appa-blue to-appa-gold" style={{ width: `${safePercent}%` }} /></div> : null}
      {detail ? <span className="mt-1.5 block truncate font-mono text-[9px] text-appa-muted" title={detail}>{detail}</span> : null}
    </div>
  );
}

function SystemFact({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2 border-b border-white/[0.055] pb-2 last:border-0">
      <span className="mt-0.5 shrink-0 text-appa-blueSoft">{icon}</span>
      <span className="min-w-0">
        <span className="block font-tech text-[9px] uppercase tracking-[0.1em] text-appa-muted">{label}</span>
        <strong className="mt-0.5 block break-words text-xs leading-5 text-appa-soft" title={value}>{value}</strong>
      </span>
    </div>
  );
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatUptime(seconds: number) {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  if (days) return `Activo ${days} d ${hours} h`;
  const minutes = Math.floor((seconds % 3_600) / 60);
  return `Activo ${hours} h ${minutes} min`;
}
