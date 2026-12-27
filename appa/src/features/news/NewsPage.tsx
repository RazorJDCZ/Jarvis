import { useEffect, useMemo, useState } from "react";
import { Bookmark, Check, ExternalLink, Newspaper, RefreshCcw, Search } from "lucide-react";
import { Badge, Button, Card, EmptyState, Input, PageHeader, Select, useToast } from "../../components/ui";
import { describeAppaError, newsApi, shellApi } from "../../services/appa";
import type { NewsArticle } from "../../types/appa";

export function NewsPage() {
  const [items, setItems] = useState<NewsArticle[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("todas");
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const toast = useToast();

  useEffect(() => {
    newsApi.cached().then(setItems).catch(() => toast.push("No se pudieron leer noticias guardadas.", "error"));
  }, []);

  async function refresh() {
    setLoading(true);
    setNotice("");
    try {
      const result = await newsApi.refresh();
      setItems(result.articles);
      setNotice(result.failed ? "Algunas fuentes no respondieron. Se conservaron las noticias guardadas." : result.updated ? "Noticias actualizadas desde RSS." : "Sin nuevas noticias; se muestran las guardadas.");
    } catch (error) {
      setNotice(describeAppaError(error, "Sin conexion. Appa mantiene las noticias guardadas."));
      setItems(await newsApi.cached().catch(() => []));
    } finally {
      setLoading(false);
    }
  }

  async function patch(id: string, update: Partial<NewsArticle>) {
    const previous = items;
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...update } : item)));
    try {
      await newsApi.updateState(id, update);
    } catch (error) {
      setItems(previous);
      toast.push(describeAppaError(error, "No se pudo actualizar la noticia."), "error");
    }
  }

  async function openArticle(url: string) {
    try {
      await shellApi.openUrl(url);
    } catch (error) {
      toast.push(describeAppaError(error, "No se pudo abrir la noticia."), "error");
    }
  }

  const categories = useMemo(() => ["todas", ...Array.from(new Set(items.map((item) => item.category).filter(Boolean)))], [items]);
  const filtered = items.filter((item) => {
    const text = `${item.title} ${item.summary} ${item.source}`.toLowerCase();
    return text.includes(query.toLowerCase()) && (category === "todas" || item.category === category);
  });
  const unread = items.filter((item) => !item.read).length;
  const lastUpdated = items.map((item) => item.queriedAt).filter(Boolean).sort().at(-1);

  return (
    <>
      <PageHeader
        eyebrow="Radar tecnológico"
        title="Noticias IA y tecnología"
        description="Fuentes RSS reales con caché local, favoritos, estado leído y funcionamiento offline."
        actions={<Button variant="primary" onClick={refresh} disabled={loading}><RefreshCcw size={16} /> {loading ? "Actualizando" : "Actualizar RSS"}</Button>}
      />

      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[260px] flex-1"><Search className="absolute left-3 top-2.5 text-appa-muted" size={16} /><Input className="pl-9" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar titulares, fuentes o resumen" /></label>
          <Select className="max-w-64" value={category} onChange={(event) => setCategory(event.target.value)}>{categories.map((item) => <option key={item}>{item}</option>)}</Select>
          <Badge tone={unread ? "gold" : "muted"}>{unread} sin leer</Badge>
          {lastUpdated ? <Badge tone="blue">última consulta {new Date(lastUpdated).toLocaleString("es-EC")}</Badge> : null}
        </div>
      </Card>

      {notice ? <p className="mb-3 text-sm text-appa-muted">{notice}</p> : null}

      {!items.length && !loading ? (
        <EmptyState icon={<Newspaper size={26} />} title="No hay noticias guardadas" description="Actualiza RSS manualmente. Si alguna fuente falla, Appa conservará lo que ya estaba guardado." action={<Button variant="primary" onClick={refresh}>Actualizar RSS</Button>} />
      ) : null}

      <section className="grid grid-cols-3 gap-3 max-[1180px]:grid-cols-2 max-[760px]:grid-cols-1">
        {filtered.map((item) => (
          <Card key={item.id} hover className={`grid min-h-[214px] grid-rows-[auto_auto_1fr_auto] gap-3 p-4 ${item.read ? "opacity-70" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <Badge tone="blue">{item.category}</Badge>
              <span className="truncate text-xs text-appa-muted">{item.source}</span>
            </div>
            <h2 className="line-clamp-2 text-base font-semibold leading-6 text-appa-soft">{item.title}</h2>
            <p className="line-clamp-3 text-sm leading-6 text-appa-muted">{item.summary || "Sin resumen disponible."}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={() => patch(item.id, { favorite: !item.favorite })}><Bookmark size={15} /> {item.favorite ? "Favorita" : "Guardar"}</Button>
              <Button variant="secondary" onClick={() => patch(item.id, { read: true })}><Check size={15} /> {item.read ? "Leída" : "Leída"}</Button>
              <Button variant="icon" onClick={() => openArticle(item.url)} aria-label={`Abrir ${item.title}`}><ExternalLink size={15} /></Button>
            </div>
          </Card>
        ))}
      </section>
    </>
  );
}
