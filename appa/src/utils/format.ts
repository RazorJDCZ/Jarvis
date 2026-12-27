export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatCurrency(value: number, currency = "USD"): string {
  return new Intl.NumberFormat("es-EC", {
    style: "currency",
    currency,
    maximumFractionDigits: value > 1000 ? 0 : 2
  }).format(value);
}

export function percent(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

export function validDate(value?: string | null): Date | null {
  if (!value) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const localNoon = new Date(year, month - 1, day, 12, 0, 0, 0);
    if (
      localNoon.getFullYear() !== year ||
      localNoon.getMonth() !== month - 1 ||
      localNoon.getDate() !== day
    ) {
      return null;
    }
    return localNoon;
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function isoDateOrNull(value?: string | null): string | null {
  return validDate(value)?.toISOString() ?? null;
}

export function shortDate(value?: string | null): string {
  if (!value) return "Sin fecha";
  const date = validDate(value);
  if (!date) return "Fecha inválida";
  return new Intl.DateTimeFormat("es-EC", {
    month: "short",
    day: "numeric"
  }).format(date);
}
