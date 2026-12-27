import { Cpu, Database, HardDrive, Thermometer, Wifi } from "lucide-react";
import { MiniChart } from "../../components/charts/MiniChart";
import { Badge, Card, PageHeader, SectionHeader, StatCard } from "../../components/ui";
import { usePremiumSystemMetrics } from "../../hooks/usePremiumSystemMetrics";
import { formatBytes } from "../../utils/format";

export function SystemPage() {
  const { metrics, history, percentages, error } = usePremiumSystemMetrics(4);

  return (
    <>
      <PageHeader
        eyebrow="PC Monitor"
        title="Sistema en tiempo real"
        description="Lectura local de CPU, RAM, disco, red, procesos y temperatura cuando el equipo lo permite."
      />

      {error ? <p className="mb-3 text-sm text-appa-red">{error}</p> : null}

      <section className="mb-4 grid grid-cols-4 gap-3 max-[1100px]:grid-cols-2 max-[680px]:grid-cols-1">
        <StatCard label="CPU" value={`${percentages.cpu.toFixed(0)}%`} helper="ahora" />
        <StatCard label="RAM" value={`${percentages.ram.toFixed(0)}%`} helper={metrics ? formatBytes(metrics.ram_used) : "local"} />
        <StatCard label="Disco" value={`${percentages.disk.toFixed(0)}%`} helper={metrics ? formatBytes(metrics.disk_used) : "local"} />
        <StatCard label="Temperatura" value={metrics?.temperature ? `${metrics.temperature.toFixed(0)} C` : "N/D"} helper={metrics?.temperature ? "sensor" : "no disponible"} tone={metrics?.temperature ? "gold" : "muted"} />
      </section>

      <section className="grid grid-cols-[1.2fr_0.8fr] gap-4 max-[1050px]:grid-cols-1">
        <Card className="p-4">
          <SectionHeader title="Gráfico vivo" description="Historial corto en memoria; no se guardan arrays infinitos." action={<Badge tone="green"><Cpu size={13} /> intervalo 4 s</Badge>} />
          <MiniChart data={history.map((point) => ({ label: point.time, value: point.cpu }))} height={260} />
          <div className="mt-3 flex flex-wrap gap-2 text-sm text-appa-muted">
            <span>RAM {percentages.ram.toFixed(0)}%</span>
            <span>Disco {percentages.disk.toFixed(0)}%</span>
            <span>{metrics?.temperature ? `Temperatura ${metrics.temperature.toFixed(0)} C` : "Temperatura: No disponible en este equipo."}</span>
          </div>
        </Card>

        <Card className="p-4">
          <SectionHeader title="Procesos principales" description="Ordenados por uso de CPU." action={<Wifi size={18} className="text-appa-gold" />} />
          <div className="grid gap-2">
            {metrics?.processes.map((process) => (
              <div key={process.pid} className="grid grid-cols-[1fr_auto_auto] gap-2 rounded-md border border-white/[0.07] bg-white/[0.035] px-3 py-2 text-sm">
                <strong className="truncate text-appa-soft">{process.name}</strong>
                <span className="text-appa-muted">{process.cpu_usage.toFixed(1)}%</span>
                <span className="text-appa-muted">{formatBytes(process.memory)}</span>
              </div>
            ))}
            {!metrics?.processes.length ? <p className="text-sm text-appa-muted">No hay procesos disponibles.</p> : null}
          </div>
          <div className="mt-4 grid gap-2 rounded-md border border-white/[0.07] bg-white/[0.035] p-3 text-sm text-appa-muted">
            <span><Database size={14} className="inline text-appa-gold" /> RAM total: {metrics ? formatBytes(metrics.ram_total) : "No disponible"}</span>
            <span><HardDrive size={14} className="inline text-appa-gold" /> Disco total: {metrics ? formatBytes(metrics.disk_total) : "No disponible"}</span>
            <span><Wifi size={14} className="inline text-appa-gold" /> Red recibida: {metrics ? formatBytes(metrics.network_received) : "No disponible"}</span>
            <span><Thermometer size={14} className="inline text-appa-gold" /> Batería: {metrics?.battery ? `${metrics.battery.percent}%` : "No disponible en este equipo."}</span>
          </div>
        </Card>
      </section>
    </>
  );
}
