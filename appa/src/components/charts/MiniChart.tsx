export function MiniChart({
  data,
  dataKey = "value",
  height = 72,
  tone = "gold",
  area = true
}: {
  data: Array<Record<string, string | number | null>>;
  dataKey?: string;
  height?: number;
  tone?: "gold" | "green" | "red";
  area?: boolean;
}) {
  const color = tone === "green" ? "#5ff3bd" : tone === "red" ? "#ff7189" : "#ff3658";
  const points = data
    .map((item) => Number(item[dataKey]))
    .filter((value) => Number.isFinite(value));

  if (points.length < 2) {
    return <div className="grid h-[72px] place-items-center rounded-sm border border-dashed border-appa-blue/15 bg-appa-blue/[0.025] font-mono text-[10px] uppercase tracking-wider text-appa-muted">Sin historial suficiente</div>;
  }

  const width = 320;
  const padding = 8;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const xStep = (width - padding * 2) / (points.length - 1);
  const yScale = (value: number) => height - padding - ((value - min) / range) * (height - padding * 2);
  const coords = points.map((value, index) => [padding + index * xStep, yScale(value)] as const);
  const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const areaPath = `${padding},${height - padding} ${line} ${width - padding},${height - padding}`;
  const last = points.at(-1);
  const first = points[0];
  const trend = first && last ? ((last - first) / Math.abs(first)) * 100 : 0;

  return (
    <figure className="relative h-full w-full" style={{ minHeight: height }}>
      <svg role="img" aria-label={`Grafico compacto, variacion ${trend.toFixed(2)}%`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <line x1={padding} y1={height - padding} x2={width - padding} y2={height - padding} stroke="rgba(63,130,255,.16)" strokeWidth="1" />
        {area ? <polygon points={areaPath} fill={color} opacity="0.13" /> : null}
        <polyline points={line} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
        <circle cx={coords.at(-1)?.[0]} cy={coords.at(-1)?.[1]} r="3" fill={color} />
      </svg>
      <span className="sr-only">Valores entre {min.toFixed(2)} y {max.toFixed(2)}</span>
    </figure>
  );
}
