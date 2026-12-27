import { useEffect, useMemo, useState } from "react";
import {
  Bot,
  BriefcaseBusiness,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  MapPin,
  Play,
  Search,
  Sparkles,
  Trash2
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  PageHeader,
  Select,
  Tabs,
  TextArea,
  useToast
} from "../../components/ui";
import { aiApi, describeAppaError, jobsApi, shellApi } from "../../services/appa";
import type { JobListing, JobSearch } from "../../types/appa";

type Tab = "searches" | "results" | "tracked" | "applied" | "discarded" | "ai";

const presets = [
  "Software Developer Intern",
  "Junior Software Developer",
  "Frontend Developer Junior",
  "Backend Developer Junior",
  "Data Analyst Intern",
  "Cybersecurity Intern",
  "QA Tester Junior",
  "Soporte TI"
];

const statusLabels: Record<JobListing["status"], string> = {
  result: "Resultado",
  saved: "Guardado",
  interested: "Me interesa",
  preparing: "Preparando",
  applied: "Postulado",
  interview: "Entrevista",
  offer: "Oferta",
  rejected: "No seleccionado",
  discarded: "Descartado",
  closed: "Cerrado"
};

const trackedStatuses = new Set<JobListing["status"]>(["saved", "interested", "preparing"]);
const appliedStatuses = new Set<JobListing["status"]>(["applied", "interview", "offer"]);

const emptyForm = {
  title: "",
  location: "Remote LATAM",
  mode: "remoto" as JobSearch["mode"],
  level: "junior" as JobSearch["level"]
};

export function JobsPage() {
  const [tab, setTab] = useState<Tab>("searches");
  const [searches, setSearches] = useState<JobSearch[]>([]);
  const [listings, setListings] = useState<JobListing[]>([]);
  const [results, setResults] = useState<JobListing[]>([]);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("todas");
  const [level, setLevel] = useState("todos");
  const [form, setForm] = useState(emptyForm);
  const [offer, setOffer] = useState("");
  const [profile, setProfile] = useState("");
  const [aiOutput, setAiOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<JobSearch | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const toast = useToast();

  useEffect(() => {
    void load();
  }, []);

  async function load() {
    try {
      const [savedSearches, savedListings] = await Promise.all([jobsApi.searches(), jobsApi.listings()]);
      setSearches(savedSearches);
      setListings(savedListings);
    } catch (error) {
      toast.push(describeAppaError(error, "No se pudo cargar el radar de empleos."), "error");
    }
  }

  function searchInput(): Omit<JobSearch, "id" | "createdAt" | "updatedAt"> {
    return {
      title: form.title.trim(),
      location: form.location.trim() || null,
      mode: form.mode,
      level: form.level,
      source: "Radar Appa",
      notes: null
    };
  }

  async function saveSearch(execute: boolean) {
    if (!form.title.trim()) {
      toast.push("Escribe primero el cargo o las palabras clave.", "error");
      return;
    }
    setActionBusy("save-search");
    try {
      const created = await jobsApi.createSearch(searchInput());
      setSearches((current) => [created, ...current]);
      toast.push("Búsqueda guardada.", "success");
      if (execute) await run(created);
    } catch (error) {
      toast.push(describeAppaError(error, "No se pudo guardar la búsqueda."), "error");
    } finally {
      setActionBusy("");
    }
  }

  async function quickRun(titleOverride?: string) {
    const title = titleOverride ?? form.title;
    if (!title.trim()) {
      toast.push("Escribe primero el cargo o las palabras clave.", "error");
      return;
    }
    if (titleOverride) setForm((current) => ({ ...current, title: titleOverride }));
    const now = new Date().toISOString();
    await run({ id: "quick-search", ...searchInput(), title: title.trim(), createdAt: now, updatedAt: now });
  }

  async function run(search: JobSearch) {
    setBusy(true);
    setResults([]);
    try {
      const found = await jobsApi.run(search);
      setResults(found);
      setListings((current) => {
        const merged = new Map(current.map((item) => [item.id, item]));
        found.forEach((item) => merged.set(item.id, item));
        return [...merged.values()];
      });
      setTab("results");
      toast.push(found.length ? `${found.length} ofertas encontradas.` : "La búsqueda terminó sin coincidencias.", found.length ? "success" : "info");
    } catch (error) {
      toast.push(describeAppaError(error, "No se pudo completar la búsqueda."), "error");
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(job: JobListing, status: JobListing["status"]) {
    setActionBusy(job.id);
    try {
      let updated: JobListing;
      try {
        updated = await jobsApi.status(job.id, status);
      } catch {
        updated = await jobsApi.upsert({ ...job, status });
      }
      const replace = (items: JobListing[]) => items.map((item) => item.id === updated.id ? updated : item);
      setListings((current) => current.some((item) => item.id === updated.id) ? replace(current) : [updated, ...current]);
      setResults(replace);
      toast.push(`Estado actualizado: ${statusLabels[status]}.`, "success");
    } catch (error) {
      toast.push(describeAppaError(error, "No se pudo actualizar la oferta."), "error");
    } finally {
      setActionBusy("");
    }
  }

  async function removeSearch() {
    if (!deleteTarget) return;
    setActionBusy("delete-search");
    setDeleteError("");
    try {
      await jobsApi.deleteSearch(deleteTarget.id);
      setSearches((current) => current.filter((item) => item.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.push("Búsqueda eliminada.", "success");
    } catch (error) {
      setDeleteError(describeAppaError(error, "No se pudo eliminar la búsqueda."));
    } finally {
      setActionBusy("");
    }
  }

  async function analyze(job?: JobListing) {
    const jobText = job ? [job.title, job.company, job.location, job.description].filter(Boolean).join("\n") : offer.trim();
    if (!jobText) {
      toast.push("Pega una oferta o elige una desde los resultados.", "error");
      return;
    }
    setOffer(jobText);
    setTab("ai");
    setActionBusy("ai");
    setAiOutput("");
    try {
      const prompt = [
        "Analiza esta oferta laboral para una postulación. Responde en español con: resumen, coincidencias, brechas, palabras clave para el CV y checklist de próximos pasos.",
        profile.trim() ? `Perfil del candidato:\n${profile.trim()}` : "",
        `Oferta:\n${jobText}`
      ].filter(Boolean).join("\n\n");
      const response = await aiApi.chat([{ role: "user", content: prompt }]);
      setAiOutput(response.content);
      if (!response.connected) toast.push(response.content, "info");
    } catch (error) {
      toast.push(describeAppaError(error, "No se pudo analizar la oferta."), "error");
    } finally {
      setActionBusy("");
    }
  }

  const tracked = useMemo(() => listings.filter((job) => trackedStatuses.has(job.status)), [listings]);
  const applied = useMemo(() => listings.filter((job) => appliedStatuses.has(job.status)), [listings]);
  const discarded = useMemo(() => listings.filter((job) => ["discarded", "rejected", "closed"].includes(job.status)), [listings]);
  const tabItems = useMemo<Array<{ id: Tab; label: string }>>(() => [
    { id: "searches", label: "Buscar" },
    { id: "results", label: `Resultados${results.length ? ` (${results.length})` : ""}` },
    { id: "tracked", label: `En seguimiento (${tracked.length})` },
    { id: "applied", label: `Postulaciones (${applied.length})` },
    { id: "discarded", label: "Archivados" },
    { id: "ai", label: "Analizar oferta" }
  ], [applied.length, results.length, tracked.length]);

  const source = tab === "results" ? results : tab === "tracked" ? tracked : tab === "applied" ? applied : discarded;
  const visible = useMemo(() => source
    .filter((job) => !query.trim() || `${job.title} ${job.company} ${job.location ?? ""}`.toLowerCase().includes(query.toLowerCase()))
    .filter((job) => mode === "todas" || job.mode === mode)
    .filter((job) => level === "todos" || job.level === level)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0)), [source, query, mode, level]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="OPORTUNIDADES"
        title="Radar de empleo"
        description="Busca ofertas reales, conserva las que importan y sigue cada postulación sin perder el hilo."
        actions={<Button variant="primary" onClick={() => setTab("searches")}><Search size={15} /> Nueva búsqueda</Button>}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Búsquedas guardadas" value={searches.length} tone="muted" />
        <Metric label="En seguimiento" value={tracked.length} tone="blue" />
        <Metric label="Postulaciones" value={applied.length} tone="green" />
        <Metric label="Entrevistas y ofertas" value={applied.filter((job) => job.status === "interview" || job.status === "offer").length} tone="gold" />
      </div>

      <Tabs value={tab} tabs={tabItems} onChange={setTab} />

      {tab === "searches" ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.75fr)]">
          <Card className="p-5">
            <div className="mb-4">
              <p className="text-sm font-semibold text-appa-soft">¿Qué empleo buscas?</p>
              <p className="mt-1 text-xs leading-5 text-appa-muted">Define lo esencial. Appa consultará las fuentes disponibles y ordenará los resultados por afinidad.</p>
            </div>
            <SearchGrid form={form} setForm={setForm} onSearch={() => void quickRun()} />
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy || actionBusy === "save-search"} onClick={() => void quickRun()}>
                <Search size={15} /> {busy ? "Buscando..." : "Buscar ahora"}
              </Button>
              <Button disabled={busy || actionBusy === "save-search"} onClick={() => void saveSearch(false)}>Guardar búsqueda</Button>
              <Button disabled={busy || actionBusy === "save-search"} onClick={() => void saveSearch(true)}><Play size={14} /> Guardar y buscar</Button>
            </div>
            <details className="mt-5 rounded-sm border border-appa-blue/15 bg-appa-blue/[0.035] p-3">
              <summary className="cursor-pointer text-sm font-medium text-appa-soft">Ideas de búsqueda rápida</summary>
              <div className="mt-3 flex flex-wrap gap-2">
                {presets.map((preset) => <Button key={preset} variant="ghost" onClick={() => void quickRun(preset)}>{preset}</Button>)}
              </div>
            </details>
          </Card>

          <Card className="p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-appa-soft">Búsquedas guardadas</p>
                <p className="mt-1 text-xs text-appa-muted">Repite una consulta sin volver a configurarla.</p>
              </div>
              <Badge tone="blue">{searches.length}</Badge>
            </div>
            <div className="space-y-3">
              {searches.length ? searches.map((search) => (
                <div key={search.id} className="rounded-sm border border-white/10 bg-black/10 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-appa-soft">{search.title}</p>
                      <p className="mt-1 flex items-center gap-1 text-xs text-appa-muted"><MapPin size={12} /> {search.location || "Cualquier ubicación"} · {search.mode} · {search.level}</p>
                    </div>
                    <Button variant="icon" title="Eliminar búsqueda" onClick={() => setDeleteTarget(search)}><Trash2 size={14} /></Button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="primary" disabled={busy} onClick={() => void run(search)}><Search size={14} /> Buscar</Button>
                    <Button onClick={() => void shellApi.openUrl(jobsApi.externalUrl(search))}><ExternalLink size={14} /> LinkedIn</Button>
                    <Button variant="ghost" onClick={() => void shellApi.openUrl(jobsApi.externalUrl(search, "google"))}>Google Jobs</Button>
                  </div>
                </div>
              )) : <p className="rounded-sm border border-dashed border-white/10 p-4 text-sm text-appa-muted">Todavía no hay búsquedas guardadas.</p>}
            </div>
          </Card>
        </div>
      ) : null}

      {!["searches", "ai"].includes(tab) ? (
        <>
          <Card className="grid gap-3 p-3 md:grid-cols-[minmax(220px,1fr)_180px_180px]">
            <label className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 text-appa-muted" size={15} />
              <Input className="w-full pl-9" placeholder="Filtrar por cargo, empresa o ciudad" value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <Select value={mode} onChange={(event) => setMode(event.target.value)}>
              <option value="todas">Todas las modalidades</option><option value="remoto">Remoto</option><option value="hibrido">Híbrido</option><option value="presencial">Presencial</option>
            </Select>
            <Select value={level} onChange={(event) => setLevel(event.target.value)}>
              <option value="todos">Todos los niveles</option><option value="pasantia">Pasantía</option><option value="junior">Junior</option><option value="medio">Medio</option><option value="senior">Senior</option>
            </Select>
          </Card>
          {visible.length ? <JobCards jobs={visible} busyId={actionBusy} setStatus={setStatus} analyze={analyze} /> : (
            <EmptyState
              icon={<BriefcaseBusiness size={22} />}
              title={tab === "results" ? "No hay resultados visibles" : "Esta etapa está vacía"}
              description={tab === "results" ? "Ajusta los filtros o inicia una búsqueda con términos más amplios." : "Cuando cambies el estado de una oferta, aparecerá aquí automáticamente."}
              action={<Button onClick={() => setTab("searches")}><Search size={14} /> Ir a buscar</Button>}
            />
          )}
        </>
      ) : null}

      {tab === "ai" ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card className="p-5">
            <div className="mb-4 flex items-center gap-2"><Sparkles className="text-appa-gold" size={18} /><h2 className="text-sm font-semibold text-appa-soft">Analizar una oferta</h2></div>
            <label className="text-xs font-medium text-appa-muted">Tu perfil o habilidades (opcional)</label>
            <TextArea className="mt-2 min-h-28 w-full" value={profile} onChange={(event) => setProfile(event.target.value)} placeholder="Experiencia, tecnologías, estudios y fortalezas..." />
            <label className="mt-4 block text-xs font-medium text-appa-muted">Texto de la oferta</label>
            <TextArea className="mt-2 min-h-48 w-full" value={offer} onChange={(event) => setOffer(event.target.value)} placeholder="Pega aquí la descripción completa de la vacante..." />
            <Button className="mt-4" variant="primary" disabled={actionBusy === "ai"} onClick={() => void analyze()}><Bot size={15} /> {actionBusy === "ai" ? "Analizando..." : "Analizar con Appa AI"}</Button>
          </Card>
          <Card className="p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-appa-soft">Plan de postulación</h2>
              {aiOutput ? <Button variant="ghost" onClick={() => void navigator.clipboard.writeText(aiOutput)}><Copy size={14} /> Copiar</Button> : null}
            </div>
            {aiOutput ? <div className="whitespace-pre-wrap text-sm leading-7 text-appa-soft">{aiOutput}</div> : <EmptyState icon={<FileText size={22} />} title="Sin análisis todavía" description="Pega una oferta o envíala desde una tarjeta de resultados." />}
          </Card>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Eliminar búsqueda"
        description={`Se eliminará “${deleteTarget?.title ?? "esta búsqueda"}”. Las ofertas que hayas guardado no se borrarán.`}
        confirmLabel="Eliminar"
        busy={actionBusy === "delete-search"}
        error={deleteError}
        onClose={() => { setDeleteTarget(null); setDeleteError(""); }}
        onConfirm={() => void removeSearch()}
      />
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: number; tone: "gold" | "green" | "blue" | "muted" }) {
  return <Card className="flex items-center justify-between gap-3 p-4"><span className="text-xs text-appa-muted">{label}</span><Badge tone={tone}>{value}</Badge></Card>;
}

function SearchGrid({ form, setForm, onSearch }: { form: typeof emptyForm; setForm: React.Dispatch<React.SetStateAction<typeof emptyForm>>; onSearch: () => void }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <label className="md:col-span-2"><span className="mb-1.5 block text-xs text-appa-muted">Cargo o palabras clave</span><Input className="w-full" autoFocus value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter") onSearch(); }} placeholder="Ej. Frontend Developer React" /></label>
      <label><span className="mb-1.5 block text-xs text-appa-muted">Ubicación</span><Input className="w-full" value={form.location} onChange={(event) => setForm((current) => ({ ...current, location: event.target.value }))} placeholder="Remote LATAM, Ecuador..." /></label>
      <label><span className="mb-1.5 block text-xs text-appa-muted">Modalidad</span><Select className="w-full" value={form.mode} onChange={(event) => setForm((current) => ({ ...current, mode: event.target.value as JobSearch["mode"] }))}><option value="remoto">Remoto</option><option value="hibrido">Híbrido</option><option value="presencial">Presencial</option><option value="cualquiera">Cualquiera</option></Select></label>
      <label><span className="mb-1.5 block text-xs text-appa-muted">Nivel</span><Select className="w-full" value={form.level} onChange={(event) => setForm((current) => ({ ...current, level: event.target.value as JobSearch["level"] }))}><option value="pasantia">Pasantía</option><option value="junior">Junior</option><option value="medio">Medio</option><option value="senior">Senior</option><option value="cualquiera">Cualquiera</option></Select></label>
    </div>
  );
}

function JobCards({ jobs, busyId, setStatus, analyze }: { jobs: JobListing[]; busyId: string; setStatus: (job: JobListing, status: JobListing["status"]) => Promise<void>; analyze: (job: JobListing) => Promise<void> }) {
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      {jobs.map((job) => (
        <Card key={job.id} className="flex min-h-64 flex-col p-5" hover>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-appa-soft">{job.title}</h2>
              <p className="mt-1 text-sm text-appa-muted">{job.company}{job.location ? ` · ${job.location}` : ""}</p>
            </div>
            {typeof job.score === "number" ? <Badge tone={job.score >= 70 ? "green" : job.score >= 50 ? "gold" : "muted"}>{job.score}% afinidad</Badge> : null}
          </div>
          <div className="mt-3 flex flex-wrap gap-2"><Badge tone="blue">{job.source || "Fuente externa"}</Badge>{job.mode ? <Badge tone="muted">{job.mode}</Badge> : null}{job.level ? <Badge tone="muted">{job.level}</Badge> : null}<Badge tone={appliedStatuses.has(job.status) ? "green" : trackedStatuses.has(job.status) ? "blue" : "muted"}>{statusLabels[job.status]}</Badge></div>
          <p className="mt-4 line-clamp-4 text-sm leading-6 text-appa-muted">{job.description || "La fuente no incluyó una descripción. Abre la oferta para revisar todos los requisitos."}</p>
          <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
            {job.url ? <Button variant="primary" onClick={() => void shellApi.openUrl(job.url!)}><ExternalLink size={14} /> Ver oferta</Button> : null}
            <Select aria-label={`Estado de ${job.title}`} disabled={busyId === job.id} value={job.status} onChange={(event) => void setStatus(job, event.target.value as JobListing["status"])}>
              {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
            <Button onClick={() => void analyze(job)}><Sparkles size={14} /> Analizar</Button>
            {job.status === "result" ? <Button onClick={() => void setStatus(job, "saved")}><CheckCircle2 size={14} /> Guardar</Button> : null}
          </div>
        </Card>
      ))}
    </div>
  );
}
