import { useEffect, useMemo, useRef, useState } from "react";
import { focusApi } from "../services/appa";
import type { FocusSession, Task } from "../types/appa";
import { validDate } from "../utils/format";
import { useAppaDataRefresh } from "./useAppaDataChanged";

export function useFocusSession() {
  const [sessions, setSessions] = useState<FocusSession[]>([]);
  const [active, setActive] = useState<FocusSession | null>(null);
  const [remaining, setRemaining] = useState(25 * 60);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState("");
  const mutationRef = useRef(false);
  const finishingRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useAppaDataRefresh(["focus"], load);

  useEffect(() => {
    if (!active || active.status !== "active") return;
    const interval = window.setInterval(() => {
      const next = remainingFromSession(active);
      setRemaining(next);
      if (next <= 0 && finishingRef.current !== active.id) {
        finishingRef.current = active.id;
        void complete(active.id);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [active?.id, active?.status, active?.plannedEndAt]);

  async function runMutation(operation: () => Promise<FocusSession>): Promise<FocusSession | null> {
    if (mutationRef.current) return null;
    mutationRef.current = true;
    if (mountedRef.current) {
      setMutating(true);
      setError("");
    }
    try {
      return await operation();
    } catch (cause) {
      if (mountedRef.current) {
        setError(cause instanceof Error ? cause.message : "No se pudo actualizar la sesión de focus.");
      }
      return null;
    } finally {
      mutationRef.current = false;
      if (mountedRef.current) setMutating(false);
    }
  }

  async function load() {
    const data = await focusApi.list().catch(() => []);
    if (!mountedRef.current) return;
    setSessions(data);
    const current = data.find((session) => session.status === "active" || session.status === "paused") ?? null;
    setActive(current);
    setRemaining(current ? remainingFromSession(current) : 25 * 60);
  }

  async function start(task?: Task | null, minutes = 25) {
    const safeMinutes = Number.isFinite(minutes) ? Math.min(180, Math.max(5, Math.round(minutes))) : 25;
    const session = await runMutation(() => focusApi.start(task?.id ?? null, task?.title ?? null, safeMinutes));
    if (!session || !mountedRef.current) return;
    finishingRef.current = null;
    setActive(session);
    setRemaining(session.remainingSeconds);
    setSessions((current) => [session, ...current]);
  }

  async function pause() {
    if (!active) return;
    const current = active;
    const session = await runMutation(() => focusApi.update(current.id, remaining, "paused", false));
    if (!session || !mountedRef.current) return;
    setActive(session);
    setSessions((items) => items.map((item) => (item.id === session.id ? session : item)));
  }

  async function resume() {
    if (!active) return;
    const current = active;
    const session = await runMutation(() => focusApi.update(current.id, remaining, "active", false));
    if (!session || !mountedRef.current) return;
    finishingRef.current = null;
    setActive(session);
    setSessions((items) => items.map((item) => (item.id === session.id ? session : item)));
  }

  async function stop() {
    if (!active) return;
    const current = active;
    const session = await runMutation(() => focusApi.update(current.id, remaining, "stopped", false));
    if (!session || !mountedRef.current) return;
    finishingRef.current = null;
    setActive(null);
    setRemaining(25 * 60);
    setSessions((items) => items.map((item) => (item.id === session.id ? session : item)));
  }

  async function complete(expectedId?: string) {
    if (!active || (expectedId && active.id !== expectedId)) return;
    const current = active;
    finishingRef.current = current.id;
    const session = await runMutation(() => focusApi.update(current.id, 0, "completed", true));
    if (!session) {
      finishingRef.current = null;
      return;
    }
    if (!mountedRef.current) return;
    setActive(null);
    setRemaining(25 * 60);
    setSessions((items) => items.map((item) => (item.id === session.id ? session : item)));
    finishingRef.current = null;
  }

  const todayCompleted = useMemo(() => {
    const today = new Date().toDateString();
    return sessions.filter((session) => {
      const started = validDate(session.startedAt);
      return session.completed && started?.toDateString() === today;
    }).length;
  }, [sessions]);

  return {
    sessions,
    active,
    remaining,
    todayCompleted,
    mutating,
    error,
    start,
    pause,
    resume,
    stop,
    complete,
    reload: load
  };
}

function remainingFromSession(session: FocusSession) {
  if (session.status === "active" && session.plannedEndAt) {
    const plannedEnd = validDate(session.plannedEndAt);
    if (plannedEnd) return Math.max(0, Math.ceil((plannedEnd.getTime() - Date.now()) / 1000));
  }
  return Math.max(0, Number.isFinite(session.remainingSeconds) ? session.remainingSeconds : 0);
}

export function formatFocusTime(seconds: number) {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = Math.floor(safeSeconds / 60);
  const rest = safeSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}
