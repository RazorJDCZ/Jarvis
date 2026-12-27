import React, { Suspense, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type { RouteId } from "../types/appa";
import { AppShell } from "../components/layout/AppShell";
import { ErrorState, LoadingState, ToastProvider } from "../components/ui";
import { settingsApi, shellApi } from "../services/appa";
import { CommandCenter } from "./CommandCenter";
import { routes } from "./routes";
import { APPA_DATA_CHANGED_EVENT, normalizeAppaResource, type AppaDataChanged } from "../hooks/useAppaDataChanged";
import { nativeInvoke } from "../services/tauri/client";
import { JarvisRecord, type RecordTarget } from "../features/today/JarvisRecord";

function isRouteId(value: unknown): value is RouteId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(routes, value);
}

export default function App() {
  return (
    <ToastProvider>
      <AppRuntime />
    </ToastProvider>
  );
}

function AppRuntime() {
  const [route, setRoute] = useState<RouteId>("dashboard");
  const [compact, setCompact] = useState(false);
  const [privacyMode, setPrivacyMode] = useState(false);
  const [startupError, setStartupError] = useState("");
  const [jarvisRecord, setJarvisRecord] = useState<RecordTarget | null>(null);
  const Page = routes[route];

  useEffect(() => {
    settingsApi
      .list()
      .then((settings) => {
        setPrivacyMode(settings.find((setting) => setting.key === "privacy_mode")?.value === "true");
        setCompact(settings.find((setting) => setting.key === "sidebar_compact")?.value === "true");
      })
      .catch((error) => {
        setStartupError(error instanceof Error ? error.message : "No se pudieron cargar los ajustes iniciales.");
      });
  }, []);

  useEffect(() => {
    const check = () => shellApi.checkDueReminders().catch(() => undefined);
    check();
    const interval = window.setInterval(check, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const listener = (event: Event) => {
      const routeId = (event as CustomEvent<RouteId>).detail;
      if (isRouteId(routeId)) setRoute(routeId);
    };
    const settingListener = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: unknown; value?: unknown }>).detail;
      if (detail?.key === "privacy_mode" && typeof detail.value === "string") {
        setPrivacyMode(detail.value === "true");
      }
      if (detail?.key === "sidebar_compact" && typeof detail.value === "string") {
        setCompact(detail.value === "true");
      }
    };
    window.addEventListener("appa-route", listener);
    window.addEventListener("appa-setting-changed", settingListener);
    let unlistenRoute: (() => void) | undefined;
    let unlistenCapture: (() => void) | undefined;
    let unlistenDataChanged: (() => void) | undefined;
    let unlistenRecord: (() => void) | undefined;
    let disposed = false;
    const takeRecord = () => {
      void nativeInvoke<RecordTarget | null>("take_jarvis_record").then((value) => {
        if (value && !disposed && ["tasks", "projects", "calendar"].includes(value.kind)) setJarvisRecord(value);
      }).catch(() => undefined);
    };
    const recordListener = (event: Event) => setJarvisRecord((event as CustomEvent<RecordTarget>).detail);
    window.addEventListener("appa-open-jarvis-record", recordListener);
    listen("appa-jarvis-record", takeRecord).then((unlisten) => {
      if (disposed) unlisten();
      else { unlistenRecord = unlisten; takeRecord(); }
    }).catch(() => undefined);
    listen<RouteId>("appa-route", (event) => {
      if (isRouteId(event.payload)) setRoute(event.payload);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlistenRoute = unlisten;
    }).catch(() => undefined);
    listen("appa-quick-capture", () => window.dispatchEvent(new CustomEvent("appa-open-capture"))).then((unlisten) => {
      if (disposed) unlisten();
      else unlistenCapture = unlisten;
    }).catch(() => undefined);
    listen<AppaDataChanged>("appa-data-changed", (event) => {
      const resource = normalizeAppaResource(event.payload?.resource);
      if (!resource) return;
      window.dispatchEvent(new CustomEvent<AppaDataChanged>(APPA_DATA_CHANGED_EVENT, {
        detail: {
          resource,
          id: typeof event.payload?.id === "string" ? event.payload.id : null,
          operation: typeof event.payload?.operation === "string" ? event.payload.operation : null
        }
      }));
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlistenDataChanged = unlisten;
    }).catch(() => undefined);
    return () => {
      disposed = true;
      window.removeEventListener("appa-route", listener);
      window.removeEventListener("appa-setting-changed", settingListener);
      unlistenRoute?.();
      unlistenCapture?.();
      unlistenDataChanged?.();
      unlistenRecord?.();
      window.removeEventListener("appa-open-jarvis-record", recordListener);
    };
  }, []);

  async function toggleCompact() {
    const next = !compact;
    setCompact(next);
    try {
      await settingsApi.save("sidebar_compact", String(next));
    } catch (error) {
      setCompact(!next);
      setStartupError(error instanceof Error ? error.message : "No se pudo guardar el modo compacto.");
    }
  }

  return (
    <>
      <AppShell route={route} compact={compact} privacyMode={privacyMode} onRoute={setRoute} onToggleCompact={toggleCompact}>
        {startupError ? <ErrorState title="Appa inicio con una advertencia" message={startupError} /> : null}
        <ModuleBoundary key={route}>
          <Suspense fallback={<LoadingState label="Cargando modulo" />}>
            <Page />
          </Suspense>
        </ModuleBoundary>
      </AppShell>
      <CommandCenter onRoute={setRoute} />
      <JarvisRecord target={jarvisRecord} close={() => setJarvisRecord(null)} />
    </>
  );
}

class ModuleBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean; message: string }> {
  state = { failed: false, message: "" };

  static getDerivedStateFromError(error: Error) {
    return { failed: true, message: error.message };
  }

  render() {
    if (this.state.failed) {
      return <ErrorState title="Este modulo no pudo abrir" message={this.state.message || "Appa mantuvo el resto de la aplicacion activa."} />;
    }
    return this.props.children;
  }
}
