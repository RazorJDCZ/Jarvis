import { invoke } from "@tauri-apps/api/core";

type TauriWindow = Window & { __TAURI_INTERNALS__?: unknown };

export function isDesktopRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in (window as TauriWindow);
}

export async function nativeInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isDesktopRuntime()) {
    throw new Error("Appa necesita ejecutarse en Tauri para usar persistencia SQLite.");
  }
  return invoke<T>(command, args);
}

export async function fetchText(url: string, timeoutMs = 6500): Promise<string> {
  if (isDesktopRuntime()) {
    return await nativeInvoke<string>("fetch_url", { url });
  }
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`La fuente respondió con ${response.status}`);
    return response.text();
  } finally {
    window.clearTimeout(timeoutId);
  }
}
