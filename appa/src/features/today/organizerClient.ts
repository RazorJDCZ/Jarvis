import { nativeInvoke } from "../../services/tauri/client";

export const organizerRequest = <T,>(operation: string, payload?: unknown, id?: string) =>
  nativeInvoke<T>("organizer_request", { operation, payload: payload ?? null, id: id ?? null });
