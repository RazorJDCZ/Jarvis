import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { searchApi } from "../../services/appa";
import { Badge, Button, Card, EmptyState, Input, PageHeader, useToast } from "../../components/ui";
import type { RouteId, SearchResult } from "../../types/appa";

const routeLabels: Partial<Record<RouteId, string>> = {
  tasks: "Tareas",
  projects: "Proyectos",
  calendar: "Agenda",
  jobs: "Empleos",
  ai: "Appa AI",
  documents: "Documentos"
};

export function SearchPage() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const requestSequence = useRef(0);
  const mounted = useRef(true);
  const toast = useToast();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestSequence.current += 1;
    };
  }, []);

  useEffect(() => {
    const term = query.trim();
    const sequence = ++requestSequence.current;
    if (term.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      try {
        const nextResults = await searchApi.query(term);
        if (mounted.current && sequence === requestSequence.current) setResults(nextResults);
      } catch (error) {
        if (mounted.current && sequence === requestSequence.current) {
          toast.push(error instanceof Error ? error.message : "No se pudo buscar.", "error");
        }
      } finally {
        if (mounted.current && sequence === requestSequence.current) setLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(timeout);
  }, [query, toast]);

  const grouped = useMemo(() => {
    return results.reduce<Record<string, SearchResult[]>>((acc, item) => {
      acc[item.kind] = [...(acc[item.kind] ?? []), item];
      return acc;
    }, {});
  }, [results]);

  function openRoute(route: RouteId) {
    window.dispatchEvent(new CustomEvent("appa-route", { detail: route }));
  }

  return (
    <>
      <PageHeader
        eyebrow="Indice local"
        title="Busqueda universal"
        description="Encuentra contenido guardado en tareas, proyectos, agenda, empleos, conversaciones AI y documentos locales."
      />

      <Card className="mb-4 p-3">
        <label className="relative block">
          <Search className="absolute left-3 top-3 text-appa-muted" size={17} />
          <Input
            className="h-11 pl-10 text-base"
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar en Appa"
          />
        </label>
      </Card>

      {query.trim().length < 2 ? (
        <EmptyState icon={<Search size={24} />} title="Escribe al menos dos caracteres" description="La busqueda usa solo la base SQLite local de Appa." />
      ) : results.length ? (
        <section className="grid gap-4">
          {Object.entries(grouped).map(([kind, items]) => (
            <Card key={kind} className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-appa-soft">{kind}</h2>
                <Badge tone="muted">{items.length}</Badge>
              </div>
              <div className="grid gap-2">
                {items.map((item) => (
                  <button
                    type="button"
                    key={`${item.kind}-${item.id}`}
                    onClick={() => openRoute(item.route)}
                    className="focus-outline flex items-start justify-between gap-3 rounded-md border border-white/10 bg-white/[0.035] p-3 text-left transition hover:border-appa-gold/25 hover:bg-white/[0.06]"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-appa-soft">{item.title}</span>
                      {item.snippet ? <span className="mt-1 line-clamp-2 block text-xs leading-5 text-appa-muted">{item.snippet}</span> : null}
                      <span className="mt-2 block text-xs text-appa-subtle">{new Date(item.updatedAt).toLocaleString("es-EC")}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 text-xs text-appa-gold">
                      {routeLabels[item.route] ?? item.route}
                      <ArrowRight size={14} />
                    </span>
                  </button>
                ))}
              </div>
            </Card>
          ))}
        </section>
      ) : (
        <EmptyState
          icon={<Search size={24} />}
          title={loading ? "Buscando" : "Sin resultados"}
          description={loading ? "Revisando el indice local." : "No hay coincidencias locales para ese termino."}
        />
      )}

      <div className="mt-4">
        <Button variant="secondary" onClick={() => setQuery("")}>Limpiar busqueda</Button>
      </div>
    </>
  );
}
