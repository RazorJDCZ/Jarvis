import { Activity } from "lucide-react";
import { useEffect, useState } from "react";
import { Card } from "../../components/ui";
import { organizerRequest } from "../today/organizerClient";

interface QuotaWindow {
  id: string;
  minutes: number | null;
  remaining: number;
  resets_at: number | null;
}

interface Quota {
  state: "current" | "stale" | "unavailable" | "disabled";
  buckets?: { name: string; windows: QuotaWindow[] }[];
}

const numbers = new Intl.NumberFormat("es-EC", { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("es-EC", { weekday: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function windowLabel(window: QuotaWindow) {
  const minutes = window.minutes;
  if (!minutes) return window.id === "secondary" ? "Ventana secundaria" : "Ventana principal";
  if (minutes % 1440 === 0) return `${minutes / 1440} días`;
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  return `${minutes} min`;
}

export function CodexQuota() {
  const [quota, setQuota] = useState<Quota>();
  const [disconnected, setDisconnected] = useState(false);

  useEffect(() => {
    let timer: number | undefined;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (!active || document.hidden || pending) return;
      pending = true;
      try {
        const next = await organizerRequest<Quota>("codex_usage");
        if (active) {
          setQuota(next);
          setDisconnected(false);
        }
      } catch {
        if (active) setDisconnected(true);
      } finally {
        pending = false;
        if (active && !document.hidden) timer = window.setTimeout(refresh, 30000);
      }
    };
    const changeVisibility = () => {
      window.clearTimeout(timer);
      if (!document.hidden) void refresh();
    };
    void refresh();
    document.addEventListener("visibilitychange", changeVisibility);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", changeVisibility);
    };
  }, []);

  const stale = quota?.state === "stale" || (disconnected && quota?.buckets?.length);
  const status = stale ? "Última cuota recibida" : disconnected ? "Conexión con Jarvis no disponible"
    : quota?.state === "current" ? "Cuenta de Codex"
    : quota?.state === "disabled" ? "Codex sin configurar en Jarvis"
    : quota ? "Cuota temporalmente no disponible" : "Consultando cuota…";

  return (
    <Card className="mb-4 flex flex-wrap items-start gap-x-8 gap-y-3 border-appa-blue/25 p-4">
      <div className="flex min-w-40 items-start gap-2.5">
        <span className="rounded-sm border border-appa-blue/25 bg-appa-blue/10 p-2 text-appa-blue">
          <Activity size={16} aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-sm font-semibold">Cuota restante de Codex</h2>
          <p className="mt-0.5 text-xs text-appa-muted" role="status">{status}</p>
        </div>
      </div>
      <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-5 gap-y-3 max-[560px]:basis-full">
        {quota?.buckets?.flatMap(bucket => bucket.windows.map(window => {
          const label = `${bucket.name === "Codex" ? "" : `${bucket.name} · `}${windowLabel(window)}`;
          return (
            <div key={`${bucket.name}-${window.id}`} className="min-w-0">
              <div className="flex justify-between gap-2 text-xs">
                <span className="break-words text-appa-muted">{label}</span>
                <strong className="shrink-0 tabular-nums">{numbers.format(window.remaining)} %</strong>
              </div>
              <div className="my-1.5 h-1 overflow-hidden rounded bg-appa-blue/15" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={window.remaining}>
                <div className="h-full rounded bg-gradient-to-r from-appa-blue to-appa-goldSoft" style={{ width: `${window.remaining}%` }} />
              </div>
              {window.resets_at && <p className="text-xs text-appa-muted">Se renueva {date.format(window.resets_at * 1000)}</p>}
            </div>
          );
        }))}
      </div>
    </Card>
  );
}
