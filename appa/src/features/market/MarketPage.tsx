import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Plus, RefreshCcw, Search, Trash2, TrendingDown, TrendingUp } from "lucide-react";
import { MiniChart } from "../../components/charts/MiniChart";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, PageHeader, SectionHeader, useToast } from "../../components/ui";
import { describeAppaError, marketApi, settingsApi } from "../../services/appa";
import type { MarketAsset } from "../../types/appa";
import { formatCurrency, percent } from "../../utils/format";

export function MarketPage() {
  const [assets, setAssets] = useState<MarketAsset[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState("");
  const [query, setQuery] = useState("");
  const [symbol, setSymbol] = useState("");
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(false);
  const [adding, setAdding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const inflight = useRef(false);
  const toast = useToast();

  useEffect(() => {
    Promise.all([marketApi.assets(), settingsApi.list()])
      .then(([items, settings]) => {
        setAssets(items);
        setSelectedSymbol(items[0]?.symbol ?? "");
        setAuto(settings.find((item) => item.key === "market_live_refresh_enabled")?.value === "true");
        const newest = items.map((item) => Date.parse(item.lastUpdated ?? "")).filter(Number.isFinite).sort((left, right) => right - left)[0] ?? 0;
        if (!items.some((item) => item.price != null) || Date.now() - newest > 6 * 60 * 60 * 1000) void refresh(true);
      })
      .catch(() => toast.push("No se pudo cargar mercado.", "error"));
  }, []);

  useEffect(() => {
    if (!auto) return;
    const interval = window.setInterval(() => {
      if (!document.hidden) refresh(true);
    }, 5 * 60_000);
    return () => window.clearInterval(interval);
  }, [auto]);

  async function refresh(silent = false) {
    if (inflight.current) return;
    inflight.current = true;
    if (!silent) setLoading(true);
    try {
      const updated = await marketApi.refresh();
      setAssets(updated);
      setSelectedSymbol((current) => current || updated[0]?.symbol || "");
      if (!silent) toast.push("Precios actualizados.", "success");
    } catch (error) {
      toast.push(describeAppaError(error, "No se pudieron actualizar precios. Se conserva la cache local."), "error");
    } finally {
      inflight.current = false;
      if (!silent) setLoading(false);
    }
  }

  async function add(value = symbol) {
    if (!value.trim()) return;
    setAdding(true);
    try {
      await marketApi.saveAsset(value);
      const selected = value.trim().toUpperCase();
      setSelectedSymbol(selected);
      setSymbol("");
      const updated = await marketApi.refresh();
      setAssets(updated);
      toast.push(`${selected} agregado y actualizado.`, "success");
    } catch (error) {
      toast.push(describeAppaError(error, "No se pudo agregar el activo."), "error");
    } finally {
      setAdding(false);
    }
  }

  async function toggleAuto() {
    const next = !auto;
    setAuto(next);
    try {
      await settingsApi.save("market_live_refresh_enabled", String(next));
      toast.push(next ? "Actualización automática cada cinco minutos." : "Actualización automática pausada.", "success");
    } catch (error) {
      setAuto(!next);
      toast.push(describeAppaError(error, "No se pudo guardar esta preferencia."), "error");
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      const updated = await marketApi.removeAsset(deleteTarget);
      setAssets(updated);
      setSelectedSymbol(updated[0]?.symbol ?? "");
      setDeleteTarget("");
      toast.push("Activo retirado de la watchlist.", "success");
    } catch (error) {
      const message = describeAppaError(error, "No se pudo quitar el activo de la watchlist.");
      setDeleteError(message);
      toast.push(message, "error");
    } finally {
      setDeleteBusy(false);
    }
  }

  const filtered = assets.filter((asset) => `${asset.symbol} ${asset.name}`.toLowerCase().includes(query.toLowerCase()));
  const selected = useMemo(() => assets.find((asset) => asset.symbol === selectedSymbol) ?? assets[0], [assets, selectedSymbol]);
  const positive = (selected?.changePercent ?? 0) >= 0;
  const lastUpdated = assets.map((asset) => asset.lastUpdated).filter(Boolean).sort().at(-1);
  const updatedCount = assets.filter((asset) => asset.status === "updated").length;
  const failedCount = assets.filter((asset) => asset.status === "error").length;
  const qualityLabel = selected?.dataQuality === "delayed_or_realtime" ? "según mercado" : selected?.dataQuality === "cache" ? "caché local" : selected?.dataQuality || "caché local";

  return (
    <>
      <PageHeader
        eyebrow="Finanzas"
        title="Mercado"
        description="Watchlist de tecnología, ETFs, oro y plata. Appa no inventa precios: muestra caché local o datos reales obtenidos del proveedor."
        actions={
          <>
            <Button variant="secondary" onClick={() => void toggleAuto()}>{auto ? <Pause size={16} /> : <Play size={16} />} {auto ? "Pausar automática" : "Automática cada 5 min"}</Button>
            <Button variant="primary" onClick={() => refresh(false)} disabled={loading}><RefreshCcw size={16} /> {loading ? "Actualizando" : "Actualizar precios"}</Button>
          </>
        }
      />

      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="green">Yahoo Finance</Badge>
          <Badge tone="gold">Información de referencia</Badge>
          <Badge tone={auto ? "blue" : "muted"}>{auto ? "auto-refresh activo" : "actualización manual"}</Badge>
          <Badge tone={failedCount ? "red" : updatedCount ? "green" : "muted"}>{updatedCount}/{assets.length} actualizados</Badge>
          {lastUpdated ? <span className="text-sm text-appa-muted">Última actualización: {new Date(lastUpdated).toLocaleString("es-EC")}</span> : <span className="text-sm text-appa-muted">Sin precios guardados todavía</span>}
          <label className="relative ml-auto min-w-[240px]"><Search className="absolute left-3 top-2.5 text-appa-muted" size={16} /><Input className="pl-9" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar activo" /></label>
          <form className="flex min-w-[280px] gap-2" onSubmit={(event) => { event.preventDefault(); void add(); }}><Input value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="AAPL, BTC-USD, EURUSD=X…" aria-label="Símbolo de mercado" /><Button type="submit" variant="primary" disabled={adding} aria-label="Agregar activo">{adding ? "…" : <Plus size={16} />}</Button></form>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3"><span className="text-xs text-appa-muted">Agregar rápido:</span>{["SPY", "QQQ", "GLD", "BTC-USD"].map((item) => <Button key={item} variant="ghost" disabled={adding || assets.some((asset) => asset.symbol === item)} onClick={() => void add(item)}>{item}</Button>)}</div>
      </Card>

      {!assets.length ? <EmptyState icon={<TrendingUp size={26} />} title="No hay activos en la watchlist" description="Restaura o agrega símbolos como AAPL, NVDA, QQQ, GLD o SLV." /> : null}

      {!!assets.length && selected ? (
        <section className="grid grid-cols-[1fr_380px] gap-4 max-[1080px]:grid-cols-1">
          <Card className="p-5">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase text-appa-gold">Activo seleccionado</p>
                <h2 className="mt-1 text-4xl font-semibold text-appa-soft">{selected.symbol}</h2>
                <p className="mt-1 text-sm text-appa-muted">{selected.name}</p>
              </div>
              <Badge tone={selected.status === "updated" ? "green" : selected.status === "error" ? "red" : "muted"}>{selected.status}</Badge>
            </div>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
              <strong className="text-4xl font-semibold text-appa-goldSoft">{selected.price != null ? formatCurrency(selected.price, selected.currency) : "Sin precio guardado"}</strong>
              {selected.changePercent != null ? (
                <span className={`flex items-center gap-2 text-lg font-semibold ${positive ? "text-appa-green" : "text-appa-red"}`}>
                  {positive ? <TrendingUp size={20} /> : <TrendingDown size={20} />} {percent(selected.changePercent)}
                </span>
              ) : null}
            </div>
            <MiniChart data={selected.history.map((point) => ({ label: point.label, value: point.value }))} dataKey="value" height={270} tone={positive ? "green" : "red"} area={false} />
            <div className="mt-4 flex flex-wrap gap-3 text-sm text-appa-muted">
              <span>Proveedor: {selected.provider || "pendiente"}</span>
              <span>Calidad: {qualityLabel}</span>
              {selected.open != null ? <span>Apertura: {formatCurrency(selected.open, selected.currency)}</span> : null}
              {selected.high != null ? <span>Max: {formatCurrency(selected.high, selected.currency)}</span> : null}
              {selected.low != null ? <span>Min: {formatCurrency(selected.low, selected.currency)}</span> : null}
              {selected.volume != null ? <span>Volumen: {selected.volume.toLocaleString("es-EC")}</span> : null}
              <span>{selected.lastUpdated ? `Actualizado ${new Date(selected.lastUpdated).toLocaleString("es-EC")}` : "Pendiente de primera actualización"}</span>
              {selected.error ? <span className="text-appa-red">{selected.error}</span> : null}
            </div>
          </Card>

          <Card className="p-3">
            <SectionHeader title="Watchlist" description="Cards compactas; el gráfico vive solo en el activo seleccionado." />
            <div className="appa-scroll grid max-h-[calc(100vh-260px)] gap-2 overflow-auto pr-1">
              {filtered.map((asset) => (
                <article key={asset.symbol} className={`relative rounded-sm border transition ${selected.symbol === asset.symbol ? "border-appa-gold/45 bg-appa-gold/10" : "border-white/[0.07] bg-white/[0.035] hover:border-appa-gold/25"}`}>
                  <button
                    type="button"
                    aria-pressed={selected.symbol === asset.symbol}
                    onClick={() => setSelectedSymbol(asset.symbol)}
                    className="focus-outline block w-full p-3 pr-10 text-left"
                  >
                    <div className="min-w-0"><strong className="block truncate text-appa-soft">{asset.symbol}</strong><span className="block truncate text-xs text-appa-muted">{asset.name}</span></div>
                    <div className="mt-3 flex items-center justify-between gap-2 text-sm">
                      <span className="text-appa-goldSoft">{asset.price != null ? formatCurrency(asset.price, asset.currency) : "Pendiente"}</span>
                      <Badge tone={(asset.changePercent ?? 0) >= 0 ? "green" : "red"}>{asset.changePercent != null ? percent(asset.changePercent) : "sin dato"}</Badge>
                    </div>
                  </button>
                  <button type="button" className="focus-outline absolute right-3 top-3 text-appa-muted hover:text-appa-red" onClick={() => { setDeleteError(""); setDeleteTarget(asset.symbol); }} aria-label={`Quitar ${asset.symbol} de la watchlist`}><Trash2 size={15} /></button>
                </article>
              ))}
            </div>
          </Card>
        </section>
      ) : null}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Quitar activo"
        description={`Se quitará ${deleteTarget || "este activo"} de tu watchlist. El símbolo podrá agregarse nuevamente más adelante.`}
        confirmLabel="Quitar de watchlist"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={remove}
        onClose={() => { setDeleteTarget(""); setDeleteError(""); }}
      />
    </>
  );
}
