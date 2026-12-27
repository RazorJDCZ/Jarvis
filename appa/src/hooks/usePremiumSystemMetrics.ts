import { useEffect, useMemo, useState } from "react";
import { systemApi } from "../services/appa";
import type { MetricPoint, SystemMetrics } from "../types/system";

export function usePremiumSystemMetrics(refreshSeconds = 4) {
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [history, setHistory] = useState<MetricPoint[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let inflight = false;
    let timeout: number | undefined;

    function schedule() {
      if (timeout !== undefined) window.clearTimeout(timeout);
      timeout = undefined;
      if (active && !document.hidden) {
        timeout = window.setTimeout(() => void load(), refreshSeconds * 1000);
      }
    }

    async function load() {
      if (inflight || document.hidden) return;
      inflight = true;
      try {
        const data = await systemApi.metrics();
        if (!active) return;
        setMetrics(data);
        setHistory((current) => {
          const point: MetricPoint = {
            time: new Date().toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
            cpu: Number(data.cpu_usage.toFixed(1)),
            ram: data.ram_total ? Number(((data.ram_used / data.ram_total) * 100).toFixed(1)) : 0,
            disk: data.disk_total ? Number(((data.disk_used / data.disk_total) * 100).toFixed(1)) : 0,
            temp: data.temperature ? Number(data.temperature.toFixed(1)) : null
          };
          return [...current.slice(-35), point];
        });
        setError(null);
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "No se pudieron leer métricas locales.");
      } finally {
        inflight = false;
        schedule();
      }
    }

    const onVisibility = () => {
      if (document.hidden) {
        if (timeout !== undefined) window.clearTimeout(timeout);
        timeout = undefined;
      } else {
        void load();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    void load();
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, [refreshSeconds]);

  const percentages = useMemo(
    () => ({
      cpu: metrics?.cpu_usage ?? 0,
      ram: metrics?.ram_total ? (metrics.ram_used / metrics.ram_total) * 100 : 0,
      disk: metrics?.disk_total ? (metrics.disk_used / metrics.disk_total) * 100 : 0
    }),
    [metrics]
  );

  return { metrics, history, percentages, error };
}
