import { useEffect, useRef } from "react";

export const APPA_DATA_CHANGED_EVENT = "appa:data-changed";

export type AppaDataChanged = {
  resource: string;
  id?: string | null;
  operation?: string | null;
};

const aliases: Record<string, string> = {
  task: "tasks",
  tasks: "tasks",
  project: "projects",
  projects: "projects",
  event: "calendar",
  events: "calendar",
  calendar: "calendar",
  calendar_event: "calendar",
  calendar_events: "calendar",
  inbox: "inbox",
  inbox_item: "inbox",
  inbox_items: "inbox"
};

export function normalizeAppaResource(resource: unknown) {
  if (typeof resource !== "string") return "";
  const normalized = resource.trim().toLowerCase();
  return aliases[normalized] ?? normalized;
}

/**
 * Refreshes a mounted view after a native Jarvis/Appa data mutation. Bursts are
 * coalesced so a compound action (for example task creation + inbox archive)
 * produces a single read and never requires continuous polling.
 */
export function useAppaDataRefresh(
  resources: readonly string[],
  refresh: () => void | Promise<void>,
  debounceMs = 180
) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const resourceKey = resources.map(normalizeAppaResource).sort().join("|");

  useEffect(() => {
    const accepted = new Set(resourceKey.split("|").filter(Boolean));
    let timeout: number | undefined;

    const onDataChanged = (rawEvent: Event) => {
      const event = rawEvent as CustomEvent<AppaDataChanged>;
      const resource = normalizeAppaResource(event.detail?.resource);
      if (!resource || (!accepted.has(resource) && !accepted.has("*"))) return;
      if (timeout !== undefined) window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        timeout = undefined;
        Promise.resolve(refreshRef.current()).catch(() => undefined);
      }, debounceMs);
    };

    window.addEventListener(APPA_DATA_CHANGED_EVENT, onDataChanged);
    return () => {
      window.removeEventListener(APPA_DATA_CHANGED_EVENT, onDataChanged);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, [resourceKey, debounceMs]);
}
