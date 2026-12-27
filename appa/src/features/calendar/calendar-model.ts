export type CalendarItemSource = "evento" | "google" | "tarea" | "recordatorio" | "proyecto";

export interface CalendarItem {
  key: string;
  id: string;
  title: string;
  detail: string;
  at: string;
  endAt?: string | null;
  allDay?: boolean;
  source: CalendarItemSource;
}

export interface MonthDay {
  date: Date;
  key: string;
  inMonth: boolean;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

export function calendarDate(value?: string | null): Date | null {
  if (!value) return null;
  const dateOnly = DATE_ONLY.exec(value);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const parsed = new Date(year, month - 1, day, 12);
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
    return parsed;
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function calendarDateKey(value: Date | string): string {
  const date = typeof value === "string" ? calendarDate(value) : value;
  if (!date || !Number.isFinite(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function startOfMonth(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), 1, 12);
}

export function moveMonth(value: Date, amount: number): Date {
  return new Date(value.getFullYear(), value.getMonth() + amount, 1, 12);
}

export function buildMonthGrid(value: Date): MonthDay[] {
  const month = startOfMonth(value);
  const mondayOffset = (month.getDay() + 6) % 7;
  const firstCell = new Date(month.getFullYear(), month.getMonth(), 1 - mondayOffset, 12);
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(firstCell);
    date.setDate(firstCell.getDate() + index);
    return {
      date,
      key: calendarDateKey(date),
      inMonth: date.getMonth() === month.getMonth() && date.getFullYear() === month.getFullYear()
    };
  });
}

export function itemDateKeys(item: CalendarItem, limit = 366): string[] {
  const start = calendarDate(item.at);
  if (!start) return [];
  const first = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 12);
  const parsedEnd = calendarDate(item.endAt);
  let last = parsedEnd
    ? new Date(parsedEnd.getFullYear(), parsedEnd.getMonth(), parsedEnd.getDate(), 12)
    : first;

  // Google Calendar representa el final de un evento de día completo como exclusivo.
  if (item.allDay && parsedEnd && last > first) last.setDate(last.getDate() - 1);
  if (last < first) last = first;

  const keys: string[] = [];
  const cursor = new Date(first);
  while (cursor <= last && keys.length < limit) {
    keys.push(calendarDateKey(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return keys;
}

export function groupItemsByDay(items: CalendarItem[]): Map<string, CalendarItem[]> {
  const grouped = new Map<string, CalendarItem[]>();
  for (const item of items) {
    for (const key of itemDateKeys(item)) {
      const dayItems = grouped.get(key) ?? [];
      dayItems.push(item);
      grouped.set(key, dayItems);
    }
  }
  for (const dayItems of grouped.values()) {
    dayItems.sort((left, right) => {
      if (Boolean(left.allDay) !== Boolean(right.allDay)) return left.allDay ? -1 : 1;
      return (calendarDate(left.at)?.getTime() ?? 0) - (calendarDate(right.at)?.getTime() ?? 0) || left.title.localeCompare(right.title, "es");
    });
  }
  return grouped;
}
